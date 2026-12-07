import random
from collections import deque
from datetime import datetime, timedelta, timezone

SECURITIES = [
    ("AAPL", "Apple Inc.", "Technology", "NASDAQ", 227.5),
    ("MSFT", "Microsoft Corp.", "Technology", "NASDAQ", 421.2),
    ("NVDA", "NVIDIA Corp.", "Technology", "NASDAQ", 138.9),
    ("JPM", "JPMorgan Chase & Co.", "Financials", "NYSE", 238.4),
    ("GS", "Goldman Sachs Group", "Financials", "NYSE", 585.1),
    ("XOM", "Exxon Mobil Corp.", "Energy", "NYSE", 114.7),
    ("CVX", "Chevron Corp.", "Energy", "NYSE", 158.3),
    ("JNJ", "Johnson & Johnson", "Health Care", "NYSE", 156.2),
    ("PFE", "Pfizer Inc.", "Health Care", "NYSE", 26.9),
    ("WMT", "Walmart Inc.", "Consumer Staples", "NYSE", 92.6),
]
WATCHLIST_EXTRA = [
    ("AMZN", 214.8),
    ("TSLA", 352.6),
    ("KO", 62.4),
    ("BAC", 46.1),
]
DESKS = ["Equities Cash", "Equities Program", "Delta One", "Market Making"]
REFERENCE = {symbol: reference for symbol, _name, _sector, _exchange, reference in SECURITIES} | dict(WATCHLIST_EXTRA)
TRADE_COUNT = 400
TICK_SECONDS = 0.5


ORDER_COUNT = 20000
EXECUTION_LIMIT = 20000
EXECUTION_HISTORY_SECONDS = 60
ORDER_TICK_SECONDS = 0.25
FILLS_PER_TICK = 90
MIN_NEW_ORDERS = 5


def stamp(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


class Orders:
    def __init__(self, rng: random.Random, count: int = ORDER_COUNT, now: datetime | None = None):
        self.rng = rng
        self.limit = count
        self.rows: dict[int, dict] = {}
        self.working: list[int] = []
        self.finished: deque[int] = deque()
        self.executions: deque[dict] = deque(maxlen=EXECUTION_LIMIT)
        self.next_id = 500000
        self.next_execution = 900000
        moment = now or datetime.now(timezone.utc)
        for i in range(count):
            row = self.create(moment - timedelta(seconds=(count - i) * 0.4))
            self.fill(row, rng.choice([0, 0, 1, 2, 3, 99]), moment - timedelta(seconds=(count - i) * 0.4 - rng.random() * 30))
            self.track(row)
        self.seed_executions(moment)

    def seed_executions(self, moment: datetime) -> None:
        traded = [row for row in self.rows.values() if row["filled"]]
        offsets = sorted(self.rng.uniform(0, EXECUTION_HISTORY_SECONDS) for _ in range(EXECUTION_LIMIT))
        for offset in reversed(offsets):
            row = self.rng.choice(traded)
            shares = max(100, int(round(row["quantity"] * self.rng.uniform(0.05, 0.35), -2)))
            self.executions.append(self.execution(row, shares, moment - timedelta(seconds=offset)))

    def execution(self, row: dict, shares: int, moment: datetime) -> dict:
        price = round(row["limit_price"] * self.rng.uniform(0.9995, 1.0005), 2)
        execution = {
            "exec_id": self.next_execution,
            "order_id": row["order_id"],
            "symbol": row["symbol"],
            "sector": row["sector"],
            "desk": row["desk"],
            "side": row["side"],
            "shares": shares,
            "price": price,
            "notional": round(shares * price, 2),
            "executed_at": stamp(moment),
        }
        self.next_execution += 1
        return execution

    def create(self, moment: datetime) -> dict:
        symbol, _name, sector, exchange, reference = self.rng.choice(SECURITIES)
        row = {
            "order_id": self.next_id,
            "symbol": symbol,
            "sector": sector,
            "exchange": exchange,
            "desk": self.rng.choice(DESKS),
            "side": "BUY" if self.rng.random() < 0.52 else "SELL",
            "quantity": self.rng.randint(1, 100) * 100,
            "limit_price": round(reference * self.rng.uniform(0.99, 1.01), 2),
            "filled": 0,
            "status": "New",
            "notional": 0.0,
            "updated_at": stamp(moment),
        }
        self.next_id += 1
        self.rows[row["order_id"]] = row
        return row

    def fill(self, row: dict, chunks: int, moment: datetime) -> int:
        executed = 0
        for _ in range(chunks):
            remaining = row["quantity"] - row["filled"]
            take = remaining if remaining <= 100 else min(remaining, max(100, int(round(remaining * self.rng.uniform(0.2, 0.6), -2))))
            row["filled"] += take
            executed += take
        self.settle(row, moment)
        return executed

    def settle(self, row: dict, moment: datetime) -> None:
        row["status"] = "Filled" if row["filled"] >= row["quantity"] else "Partially filled" if row["filled"] else "New"
        row["notional"] = round(row["filled"] * row["limit_price"], 2)
        row["updated_at"] = stamp(moment)

    def track(self, row: dict) -> None:
        if row["status"] == "Filled":
            self.finished.append(row["order_id"])
        else:
            self.working.append(row["order_id"])

    def snapshot(self) -> dict:
        return {
            "tables": {
                "orders": {"rows": list(self.rows.values()), "index": "order_id", "schema": {"limit_price": "float", "notional": "float", "updated_at": "datetime"}},
                "executions": {"rows": list(self.executions), "limit": EXECUTION_LIMIT, "schema": {"price": "float", "notional": "float", "executed_at": "datetime"}},
            }
        }

    def step(self, now: datetime | None = None) -> list[dict]:
        moment = now or datetime.now(timezone.utc)
        changed = {}
        executed = []
        for order_id in self.rng.sample(self.working, k=min(FILLS_PER_TICK, len(self.working))):
            row = self.rows[order_id]
            shares = self.fill(row, 1, moment)
            executed.append(self.execution(row, shares, moment))
            changed[order_id] = row
        self.executions.extend(executed)
        completed = [order_id for order_id, row in changed.items() if row["status"] == "Filled"]
        self.finished.extend(completed)
        for _ in range(max(MIN_NEW_ORDERS, len(completed) + self.rng.randint(-3, 3))):
            row = self.create(moment)
            self.working.append(row["order_id"])
            changed[row["order_id"]] = row
        self.working = [order_id for order_id in self.working if self.rows[order_id]["status"] != "Filled"]
        messages = [{"op": "upsert", "table": "orders", "rows": list(changed.values())}, {"op": "upsert", "table": "executions", "rows": executed}]
        gone = []
        while len(self.rows) - len(gone) > self.limit and self.finished:
            gone.append(self.finished.popleft())
        for order_id in gone:
            del self.rows[order_id]
        if gone:
            messages.append({"op": "remove", "table": "orders", "ids": gone})
        return messages


def securities() -> list[dict]:
    return [{"symbol": symbol, "name": name, "sector": sector, "exchange": exchange} for symbol, name, sector, exchange, _ in SECURITIES]


def trades(count: int = TRADE_COUNT) -> list[dict]:
    rng = random.Random(20261125)
    rows = []
    for i in range(count):
        symbol = rng.choice(SECURITIES)[0]
        quantity = rng.randint(1, 50) * 100
        price = round(REFERENCE[symbol] * rng.uniform(0.985, 1.015), 2)
        minute = rng.randrange(390)
        seconds = (14 * 60 + 30 + minute) * 60 + rng.randrange(60)
        hours, rest = divmod(seconds, 3600)
        stamp = f"{hours:02d}:{rest // 60:02d}:{rest % 60:02d}"
        rows.append(
            {
                "trade_id": 100000 + i,
                "symbol": symbol,
                "desk": rng.choice(DESKS),
                "side": "BUY" if rng.random() < 0.52 else "SELL",
                "quantity": quantity,
                "price": price,
                "notional": round(quantity * price, 2),
                "trade_date": "2026-11-24",
                "traded_at": f"2026-11-24T{stamp}Z",
            }
        )
    return rows


def quote(symbol: str, last: float, volume: int, previous: float | None = None) -> dict:
    return {
        "symbol": symbol,
        "bid": round(last - 0.02, 2),
        "ask": round(last + 0.02, 2),
        "last": last,
        "change": round(last - (previous if previous is not None else last), 2),
        "volume": volume,
    }


def watchlist() -> dict[str, dict]:
    return {symbol: quote(symbol, reference, 1000) for symbol, _name, _sector, _exchange, reference in SECURITIES}


def step(rows: dict[str, dict], rng: random.Random, tick: int) -> list[dict]:
    messages = []
    moved = []
    for symbol in rng.sample(sorted(rows), k=min(4, len(rows))):
        current = rows[symbol]
        last = round(max(0.01, current["last"] * (1 + rng.uniform(-0.002, 0.002))), 2)
        rows[symbol] = quote(symbol, last, current["volume"] + rng.randint(1, 20) * 100, current["last"])
        moved.append(rows[symbol])
    messages.append({"op": "upsert", "rows": moved})
    if tick % 12 == 0 and len(rows) > 5:
        gone = rng.choice(sorted(rows))
        del rows[gone]
        messages.append({"op": "remove", "ids": [gone]})
    elif tick % 12 == 6:
        missing = [(symbol, reference) for symbol, reference in WATCHLIST_EXTRA if symbol not in rows]
        if missing:
            symbol, reference = rng.choice(missing)
            rows[symbol] = quote(symbol, reference, 1000)
            messages.append({"op": "upsert", "rows": [rows[symbol]]})
    return messages
