import logging
import time

import broker
import ssrm
from broker import Source, SourceError
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("ag-grid")

CALL_HEADER = "x-workspace-call"
MAX_SQL = 4096
RESULT_KEYS = ("columns", "rows", "truncated", "elapsedMs")


class BadCall(Exception): ...


def sql_schema(source: Source, _args: dict) -> dict:
    return {"schema": source.schema()}


def sql_query(source: Source, args: dict) -> dict:
    sql = args.get("sql")
    if not isinstance(sql, str) or not sql.strip() or len(sql) > MAX_SQL:
        raise BadCall(f"sql is a query of 1 to {MAX_SQL} characters")
    answer = source.ask(sql)
    return {key: answer[key] for key in RESULT_KEYS if key in answer}


ROUTES = {
    "ssrm_columns": ssrm.columns,
    "ssrm_rows": ssrm.rows,
    "sql_schema": sql_schema,
    "sql_query": sql_query,
}


def create_app(about: dict, routes: dict = ROUTES, client_factory=broker.client) -> Starlette:
    client = client_factory()

    async def get_identity(_request: Request) -> JSONResponse:
        return JSONResponse(about)

    async def get_health(_request: Request) -> JSONResponse:
        return JSONResponse({"ok": True})

    async def post_route(request: Request) -> JSONResponse:
        route = request.path_params["route"]
        if route not in routes:
            return JSONResponse({"detail": "no such route"}, status_code=404)
        try:
            body = await request.json()
        except ValueError:
            return JSONResponse({"detail": "the body is not JSON"}, status_code=400)
        if not isinstance(body, dict):
            return JSONResponse({"detail": "the body is not an object"}, status_code=400)
        args = body.get("args") if isinstance(body.get("args"), dict) else {}
        token = request.headers.get(CALL_HEADER, "")
        if not token:
            return JSONResponse({"detail": "the call token was not sent"}, status_code=400)
        started = time.monotonic()
        outcome = "ok"
        try:
            answer = await run_in_threadpool(routes[route], Source(token, client), args)
        except BadCall as error:
            return JSONResponse({"detail": str(error)}, status_code=400)
        except (ssrm.QueryError, SourceError) as error:
            outcome = "refused"
            answer = {"error": str(error)}
        log.info("route=%s outcome=%s ms=%s", route, outcome, round((time.monotonic() - started) * 1000))
        return JSONResponse(answer)

    return Starlette(
        routes=[
            Route("/.workspace/identity", get_identity, methods=["GET"]),
            Route("/.workspace/health", get_health, methods=["GET"]),
            Route("/.workspace/routes/{route}", post_route, methods=["POST"]),
        ]
    )
