import asyncio
import contextlib
import json
import random

import market
import perspective_server
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route, WebSocketRoute

ORIGINS = ["http://localhost:3000", "http://localhost:1420"]
CATEGORY = "Perspective"

SELECTION_PARAM = {
    "paramName": "selection",
    "type": "text",
    "label": "Selection",
    "description": 'The trades to show, as JSON text: {"filters": [["desk", "==", "Delta One"]]}. Each filter is a column, == or in, and a value, or a list of values for in. Another card writes it with Use as dashboard filter. Empty shows every trade.',
    "show": False,
    "in": "body",
    "value": "",
}

TRADE_COLUMNS = ["quantity", "notional"]
VIRTUAL_FEATURES = {"group_rollup_mode": ["rollup", "flat"]}
JOIN = {"name": "trades_by_security", "left": "trades", "right": "securities", "on": "symbol", "join_type": "left"}


def widget(name: str, description: str, kind: str, endpoint: str, **extra) -> dict:
    return {"name": name, "description": description, "category": CATEGORY, "type": kind, "endpoint": endpoint, "gridData": {"w": 40, "h": 24}, **extra}


WIDGETS = {
    "perspective_trades": widget(
        "Trades by sector",
        "perspective: trades and securities as two tables and a join, grouped by sector and symbol",
        "perspective",
        "/perspective/trades",
        data={"perspective": {"table": "trades_by_security", "plugin": "Datagrid", "group_by": ["sector", "symbol"], "columns": TRADE_COLUMNS, "aggregates": {"quantity": "sum", "notional": "sum"}}},
    ),
    "perspective_desks": widget(
        "Notional by desk",
        "perspective: the same endpoint as a bar chart of notional by desk, split by side",
        "perspective",
        "/perspective/trades",
        data={"perspective": {"table": "trades", "plugin": "Y Bar", "group_by": ["desk"], "split_by": ["side"], "columns": ["notional"], "group_rollup_mode": "flat", "plugin_config": {"include_zero": True, "domain_mode": "fit"}}},
        gridData={"w": 24, "h": 18},
    ),
    "perspective_blotter": widget(
        "Trade blotter",
        "perspective: the trades as they are, sorted by time, with a computed column",
        "perspective",
        "/perspective/trades",
        data={"perspective": {"table": "trades", "plugin": "Datagrid", "sort": [["traded_at", "desc"]], "expressions": {"fee": '"notional" * 0.0001'}, "columns": ["trade_id", "symbol", "desk", "side", "quantity", "price", "notional", "fee", "traded_at"], "plugin_config": {"row_height": 26, "column_menus": True}}},
    ),
    "perspective_selected": widget(
        "Trades of the selection",
        "perspective: the trades filtered by the selection another card sends through the selection param",
        "perspective",
        "/perspective/trades/selected",
        method="POST",
        params=[SELECTION_PARAM],
        data={"perspective": {"table": "trades", "plugin": "Datagrid"}},
    ),
    "perspective_quotes": widget(
        "Live watchlist",
        "perspective-streaming: quotes that tick, with symbols that leave and join the watchlist, keyed by symbol",
        "perspective-streaming",
        "/perspective/quotes",
        data={"perspective-streaming": {"index": "symbol", "schema": {"bid": "float", "ask": "float", "last": "float", "change": "float"}, "plugin": "Datagrid", "sort": [["symbol", "asc"]]}, "streamEndpoint": "/perspective/quotes/stream"},
        gridData={"w": 24, "h": 18},
    ),
    "perspective_orders": widget(
        "Live order flow",
        "perspective-streaming: twenty thousand orders that fill in place while new orders arrive and filled ones leave, and the executions of the last minute as a rolling window",
        "perspective-streaming",
        "/perspective/orders",
        data={
            "perspective-streaming": {
                "table": "orders",
                "plugin": "Datagrid",
                "columns": ["symbol", "side", "quantity", "filled", "status", "updated_at"],
                "sort": [["updated_at", "desc"]],
            },
            "streamEndpoint": "/perspective/orders/stream",
        },
        gridData={"w": 40, "h": 30},
    ),
    "perspective_server": widget(
        "Trades on a Perspective server",
        "perspective-websocket: the table trades of a Perspective server that this app hosts, with its own client over a WebSocket, grouped and charted by the server while it takes new trades every second",
        "perspective-websocket",
        "/perspective/server",
        data={"perspective-websocket": {"table": "trades", "plugin": "Datagrid", "columns": ["traded_at", "symbol", "desk", "side", "quantity", "price", "notional"], "sort": [["traded_at", "desc"]]}},
    ),
    "perspective_ticks": widget(
        "Tick history, in DuckDB",
        "perspective-virtual: two million ticks in a DuckDB behind the DuckDB web server, grouped, sorted, filtered and computed there by Perspective's DuckDB virtual server and drawn from the visible rows",
        "perspective-virtual",
        "/perspective/ticks",
        data={"perspective-virtual": {"engine": "duckdb", "table": "data.ticks", "plugin": "Datagrid", "columns": ["traded_at", "symbol", "side", "size", "price", "notional"], "pageSize": 500, "features": VIRTUAL_FEATURES}},
    ),
    "perspective_ticks_clickhouse": widget(
        "Tick history, in ClickHouse",
        "perspective-virtual: the same ticks in a ClickHouse that the organization maps to the plugin's clickhouse data source, queried there by Perspective's ClickHouse virtual server",
        "perspective-virtual",
        "/perspective/ticks",
        data={"perspective-virtual": {"engine": "clickhouse", "table": "ticks", "plugin": "Datagrid", "columns": ["traded_at", "symbol", "side", "size", "price", "notional"], "pageSize": 500, "features": VIRTUAL_FEATURES}},
    ),
}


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
    return JSONResponse(WIDGETS)


def trade_tables(rows: list[dict]) -> dict:
    return {
        "tables": {
            "trades": {"rows": rows, "index": "trade_id", "schema": {"price": "float", "notional": "float"}},
            "securities": {"rows": market.securities()},
        },
        "joins": [JOIN],
    }


async def trades(_request: Request) -> JSONResponse:
    return JSONResponse(trade_tables(market.trades()))


def selected(rows: list[dict], text: object) -> list[dict]:
    try:
        filters = json.loads(text)["filters"] if isinstance(text, str) and text else []
    except (ValueError, KeyError, TypeError):
        return rows
    for entry in filters:
        if not isinstance(entry, list) or len(entry) < 3 or entry[1] not in ("==", "in"):
            continue
        column, operator, value = entry[0], entry[1], entry[2]
        rows = [row for row in rows if (row.get(column) == value if operator == "==" else row.get(column) in value)]
    return rows


async def trades_selected(request: Request) -> JSONResponse:
    body = await body_of(request)
    return JSONResponse(trade_tables(selected(market.trades(), body.get("selection"))))


async def quotes(_request: Request) -> JSONResponse:
    return JSONResponse(list(market.watchlist().values()))


async def quote_stream(websocket) -> None:
    await websocket.accept()
    rng = random.Random()
    rows = market.watchlist()
    await websocket.send_text(json.dumps({"op": "snapshot", "rows": list(rows.values())}))
    tick = 0
    try:
        while True:
            await asyncio.sleep(market.TICK_SECONDS)
            tick += 1
            for message in market.step(rows, rng, tick):
                await websocket.send_text(json.dumps(message))
    except Exception:
        return


class OrderFeed:
    def __init__(self) -> None:
        self.book = market.Orders(random.Random())
        self.subscribers: set[asyncio.Queue] = set()

    async def run(self) -> None:
        while True:
            await asyncio.sleep(market.ORDER_TICK_SECONDS)
            messages = self.book.step()
            for queue in list(self.subscribers):
                try:
                    queue.put_nowait(messages)
                except asyncio.QueueFull:
                    self.subscribers.discard(queue)
                    queue.get_nowait()
                    queue.put_nowait(None)


FEED = OrderFeed()


async def orders(_request: Request) -> JSONResponse:
    return JSONResponse(FEED.book.snapshot())


async def order_stream(websocket) -> None:
    await websocket.accept()
    queue: asyncio.Queue = asyncio.Queue(maxsize=400)
    FEED.subscribers.add(queue)
    try:
        while True:
            batch = await queue.get()
            if batch is None:
                return
            for message in batch:
                await websocket.send_text(json.dumps(message))
    except Exception:
        return
    finally:
        FEED.subscribers.discard(queue)


@contextlib.asynccontextmanager
async def lifespan(_app):
    tasks = [asyncio.create_task(FEED.run()), asyncio.create_task(perspective_server.trickle())]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()


async def ticks(_request: Request) -> JSONResponse:
    return JSONResponse({})


app = Starlette(
    routes=[
        Route("/widgets.json", widgets, methods=["GET"]),
        Route("/perspective/trades", trades, methods=["GET"]),
        Route("/perspective/trades/selected", trades_selected, methods=["POST"]),
        Route("/perspective/quotes", quotes, methods=["GET"]),
        WebSocketRoute("/perspective/quotes/stream", quote_stream),
        Route("/perspective/orders", orders, methods=["GET"]),
        WebSocketRoute("/perspective/orders/stream", order_stream),
        Route("/perspective/ticks", ticks, methods=["GET"]),
        Route("/perspective/server", perspective_server.address, methods=["GET"]),
        WebSocketRoute("/perspective/ws", perspective_server.socket),
    ],
    middleware=[Middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST", "OPTIONS"], allow_headers=["*"])],
    lifespan=lifespan,
)
