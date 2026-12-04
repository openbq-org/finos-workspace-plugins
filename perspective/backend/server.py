import base64
import binascii
import json
import logging
import re
import time

from limits import parse_features, parse_page_size
from sessions import ENGINES, Sessions, TooManySessions
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("perspective")

CALL_HEADER = "x-workspace-call"
MAX_MESSAGES = 64
SESSION_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")


class BadCall(Exception):
    ...


def session_of(args: dict) -> tuple[str, str]:
    engine, session_id = args.get("engine"), args.get("session")
    if engine not in ENGINES:
        raise BadCall(f"engine is one of {', '.join(ENGINES)}")
    if not isinstance(session_id, str) or not SESSION_ID.match(session_id):
        raise BadCall("session is 8 to 64 letters, digits and hyphens")
    return engine, session_id


def build_routes(sessions: Sessions) -> dict:
    def request_route(token: str, caller: str, args: dict) -> dict:
        engine, session_id = session_of(args)
        try:
            encoded = json.loads(args.get("messages") or "null")
            if not isinstance(encoded, list) or not encoded or len(encoded) > MAX_MESSAGES:
                raise ValueError
            messages = [base64.b64decode(text, validate=True) for text in encoded]
        except (ValueError, TypeError, binascii.Error) as error:
            raise BadCall(f"messages is a JSON list of 1 to {MAX_MESSAGES} base64 strings") from error
        try:
            features, page_size = parse_features(args.get("features")), parse_page_size(args.get("page_size"))
        except ValueError as error:
            raise BadCall(str(error)) from error
        try:
            session = sessions.get(caller, engine, session_id, features, page_size)
        except TooManySessions as error:
            raise BadCall("too many open sessions") from error
        return {"messages": [base64.b64encode(response).decode() for response in session.handle(token, messages)]}

    def close_route(token: str, caller: str, args: dict) -> dict:
        _engine, session_id = session_of(args)
        return {"closed": sessions.close(caller, session_id, token)}

    return {"request": request_route, "close": close_route}


def create_app(about: dict, routes: dict) -> Starlette:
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
        caller = (body.get("caller") or {}).get("id") if isinstance(body.get("caller"), dict) else None
        caller = caller if isinstance(caller, str) else ""
        token = request.headers.get(CALL_HEADER, "")
        if not token:
            return JSONResponse({"detail": "the call token was not sent"}, status_code=400)
        started = time.monotonic()
        try:
            answer = await run_in_threadpool(routes[route], token, caller, args)
        except BadCall as error:
            return JSONResponse({"detail": str(error)}, status_code=400)
        log.info("route=%s ms=%s caller=%s", route, round((time.monotonic() - started) * 1000), caller[:8] or "-")
        return JSONResponse(answer)

    return Starlette(
        routes=[
            Route("/.workspace/identity", get_identity, methods=["GET"]),
            Route("/.workspace/health", get_health, methods=["GET"]),
            Route("/.workspace/routes/{route}", post_route, methods=["POST"]),
        ]
    )
