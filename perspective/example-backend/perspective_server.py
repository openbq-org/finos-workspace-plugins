import asyncio
import base64
import hashlib
import hmac
import os
import random
import secrets
import time

import market
import perspective
from perspective.handlers.starlette import PerspectiveStarletteHandler
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.websockets import WebSocketDisconnect

PUBLIC = os.environ.get("PERSPECTIVE_SERVER_URL", "ws://localhost:7810").rstrip("/")
KEY = os.environ.get("PERSPECTIVE_SERVER_KEY", "").encode() or secrets.token_bytes(32)
TOKEN_SECONDS = 600
TRADES_PER_SECOND = 3
SCHEMA = {
    "trade_id": "integer",
    "symbol": "string",
    "desk": "string",
    "side": "string",
    "quantity": "integer",
    "price": "float",
    "notional": "float",
    "trade_date": "date",
    "traded_at": "datetime",
}

server = perspective.Server()
table = server.new_local_client().table(SCHEMA, name="trades", index="trade_id")
table.update(market.trades())
next_id = 100000 + market.TRADE_COUNT


def sign(payload: str) -> str:
    return hmac.new(KEY, payload.encode(), hashlib.sha256).hexdigest()


def issue(user: str, now: float) -> str:
    payload = f"{user}|{int(now) + TOKEN_SECONDS}"
    return base64.urlsafe_b64encode(f"{payload}|{sign(payload)}".encode()).decode()


def valid(token: str, now: float) -> bool:
    try:
        payload, signature = base64.urlsafe_b64decode(token.encode()).decode().rsplit("|", 1)
        expiry = int(payload.rsplit("|", 1)[1])
    except (ValueError, IndexError):
        return False
    return hmac.compare_digest(signature, sign(payload)) and expiry > now


async def address(request: Request) -> JSONResponse:
    user = request.headers.get("x-workspace-user")
    if not user:
        return JSONResponse({"error": "the request names no user"}, status_code=401)
    return JSONResponse({"url": f"{PUBLIC}/perspective/ws?token={issue(user, time.time())}"})


async def socket(websocket) -> None:
    if not valid(websocket.query_params.get("token", ""), time.time()):
        await websocket.close(code=1008)
        return
    try:
        await PerspectiveStarletteHandler(perspective_server=server, websocket=websocket).run()
    except WebSocketDisconnect:
        return


def trade(rng: random.Random, identifier: int) -> dict:
    symbol = rng.choice(market.SECURITIES)[0]
    quantity = rng.randint(1, 50) * 100
    price = round(market.REFERENCE[symbol] * rng.uniform(0.985, 1.015), 2)
    now = time.gmtime()
    return {
        "trade_id": identifier,
        "symbol": symbol,
        "desk": rng.choice(market.DESKS),
        "side": "BUY" if rng.random() < 0.52 else "SELL",
        "quantity": quantity,
        "price": price,
        "notional": round(quantity * price, 2),
        "trade_date": time.strftime("%Y-%m-%d", now),
        "traded_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", now),
    }


async def trickle() -> None:
    global next_id
    rng = random.Random()
    while True:
        await asyncio.sleep(1)
        rows = [trade(rng, next_id + i) for i in range(TRADES_PER_SECOND)]
        next_id += TRADES_PER_SECOND
        table.update(rows)
