"""The data backend of the `ag-grid` plugin: its example widgets of every widget type.

    .venv/bin/uvicorn server:app --host 127.0.0.1 --port 7800

Then add http://localhost:7800 under Connections in FINOS Workspace (README.md).
"""

import json
import time

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route, WebSocketRoute

import ag_table_chart
import chart_types
import grids
import files
import instruments
import positions
import sqldb
import trades

ORIGINS = ["http://localhost:3000", "http://localhost:1420"]
LIVE_SECONDS = 5

TABLES = {
    "assets": ag_table_chart.assets,
    "projects": ag_table_chart.projects,
    "time-series": ag_table_chart.time_series,
    "regions": ag_table_chart.regions,
    "sparklines": ag_table_chart.sparklines,
    "profit-loss": ag_table_chart.profit_loss,
    "companies": ag_table_chart.companies,
    "trades-by-desk": ag_table_chart.trades_by_desk,
    "directory": ag_table_chart.directory,
    "quarterly": ag_table_chart.quarterly,
}


def table(build):
    async def handler(_request: Request) -> JSONResponse:
        return JSONResponse(build())

    return handler


async def body_of(request: Request) -> dict:
    raw = await request.body()
    if not raw:
        return {}
    try:
        body = json.loads(raw)
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


async def widgets(_request: Request) -> JSONResponse:
    return JSONResponse({**ag_table_chart.WIDGETS, **grids.WIDGETS, **chart_types.widgets()})


async def company(request: Request) -> JSONResponse:
    return JSONResponse(ag_table_chart.company(request.query_params.get("symbol", "")))


async def live(_request: Request) -> JSONResponse:
    return JSONResponse(ag_table_chart.live(int(time.time() // LIVE_SECONDS)))


async def positions_book(request: Request) -> JSONResponse:
    positions.BOOK.apply((await body_of(request)).get("event"))
    return JSONResponse(positions.BOOK.answer())


async def trades_ssrm(request: Request) -> JSONResponse:
    try:
        return JSONResponse(trades.ssrm(await body_of(request)))
    except trades.RequestError as error:
        return JSONResponse({"error": str(error)})


def file_response(content: bytes, name: str, media_type: str) -> Response:
    return Response(content, media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{name}"'})


async def positions_file(_request: Request) -> Response:
    return file_response(files.workbook_bytes(), "positions.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


async def trades_file(_request: Request) -> Response:
    return file_response(files.trades_csv()["csv"].encode(), "trades.csv", "text/csv")


def number(request: Request, name: str, default: int) -> int:
    try:
        return int(request.query_params.get(name, default))
    except ValueError as error:
        raise trades.RequestError(f"{name} is not a whole number.") from error


async def infinite_state(request: Request) -> JSONResponse:
    body = await body_of(request)
    try:
        rows, total = trades.block(body.get("startRow", 0), body.get("endRow", 50), body.get("sortModel"), body.get("filterModel"))
        return JSONResponse({"rowData": rows, "rowCount": total})
    except trades.RequestError as error:
        return JSONResponse({"error": str(error)})


def filter_model_of(request: Request) -> dict:
    text = request.query_params.get("filterModel")
    if not text:
        return {}
    try:
        model = json.loads(text)
    except ValueError as error:
        raise trades.RequestError("filterModel is not JSON.") from error
    if not isinstance(model, dict):
        raise trades.RequestError("filterModel is not an object.")
    return model


async def infinite_rest(request: Request) -> JSONResponse:
    try:
        offset, limit = number(request, "offset", 0), number(request, "limit", 50)
        sort = request.query_params.get("sort")
        order = "desc" if request.query_params.get("order") == "desc" else "asc"
        rows, total = trades.block(offset, offset + limit, [{"colId": sort, "sort": order}] if sort else [], filter_model_of(request))
        return JSONResponse({"items": rows, "total": total})
    except trades.RequestError as error:
        return JSONResponse({"error": str(error)})


async def infinite_list(request: Request) -> JSONResponse:
    try:
        skip, top = number(request, "skip", 0), number(request, "top", 50)
        rows, _total = trades.block(skip, skip + top)
        return JSONResponse(rows)
    except trades.RequestError as error:
        return JSONResponse({"error": str(error)})


async def tape_rows(_request: Request) -> JSONResponse:
    return JSONResponse(instruments.tape_rows())


async def instrument_rows(_request: Request) -> JSONResponse:
    return JSONResponse(instruments.snapshot_rows())


async def sql_pages(request: Request) -> JSONResponse:
    body = await body_of(request)
    try:
        return JSONResponse(sqldb.page(body.get("sql", ""), body))
    except sqldb.QueryError as error:
        return JSONResponse({"schema": sqldb.schema(), "error": str(error)})


async def sql_source(request: Request) -> JSONResponse:
    body = await body_of(request)
    try:
        return JSONResponse(sqldb.run(body.get("sql", ""), sqldb.MAX_SOURCE_SQL))
    except sqldb.QueryError as error:
        return JSONResponse({"error": str(error)})


async def sql(request: Request) -> JSONResponse:
    body = await body_of(request)
    try:
        return JSONResponse(sqldb.run(body.get("sql", "")))
    except sqldb.QueryError as error:
        return JSONResponse({"schema": sqldb.schema(), "error": str(error)})


app = Starlette(
    routes=[
        Route("/widgets.json", widgets, methods=["GET"]),
        *[Route(f"/ag-table-chart/{name}", table(build), methods=["GET"]) for name, build in TABLES.items()],
        *[Route(f"/ag-grid/charts/{name}", table(build), methods=["GET"]) for name, build in chart_types.TABLES.items()],
        Route("/ag-table-chart/company", company, methods=["GET"]),
        Route("/ag-table-chart/live", live, methods=["GET"]),
        Route("/ag-grid/positions", positions_book, methods=["POST"]),
        Route("/ag-grid/trades/ssrm", trades_ssrm, methods=["POST"]),
        Route("/ag-grid/files/positions.xlsx", positions_file, methods=["GET"]),
        Route("/ag-grid/files/trades.csv", trades_file, methods=["GET"]),
        Route("/ag-grid/trades/infinite/state", infinite_state, methods=["POST"]),
        Route("/ag-grid/trades/infinite/rest", infinite_rest, methods=["GET"]),
        Route("/ag-grid/trades/infinite/list", infinite_list, methods=["GET"]),
        WebSocketRoute("/ag-grid/trades/updates", instruments.trade_updates),
        Route("/ag-grid/instruments", instrument_rows, methods=["GET"]),
        Route("/ag-grid/tape", tape_rows, methods=["GET"]),
        Route("/ag-grid/files/positions", table(files.positions_workbook), methods=["GET"]),
        Route("/ag-grid/files/trades-csv", table(files.trades_csv), methods=["GET"]),
        WebSocketRoute("/ag-grid/tape/stream", instruments.tape),
        WebSocketRoute("/ag-grid/instruments/stream", instruments.stream),
        Route("/ag-grid/sql", sql, methods=["POST"]),
        Route("/sql", sql_source, methods=["POST"]),
        Route("/ag-grid/sql-pages", sql_pages, methods=["POST"]),
    ],
    middleware=[Middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST", "OPTIONS"], allow_headers=["*"])],
)
