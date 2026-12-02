import threading
import time

import httpx
import perspective
from broker import BrokerError, ClickhouseBrokerDb, DuckDBBrokerDb
from limits import Limited
from perspective.virtual_servers.clickhouse import ClickhouseVirtualServerHandler
from perspective.virtual_servers.duckdb import DuckDBVirtualServerHandler

ENGINES = ("duckdb", "clickhouse")
IDLE_SECONDS = 300.0
MAX_SESSIONS = 64


class TooManySessions(Exception):
    ...


class Session:
    def __init__(self, engine: str, session_id: str, client: httpx.Client | None, clock, features: dict | None = None, page_size: int | None = None) -> None:
        self.engine = engine
        self.clock = clock
        self.db = DuckDBBrokerDb(engine, session_id, client) if engine == "duckdb" else ClickhouseBrokerDb(engine, client)
        self.responses: list[bytes] = []
        handler = DuckDBVirtualServerHandler(self.db) if engine == "duckdb" else ClickhouseVirtualServerHandler(self.db)
        self.limits = Limited(handler, features, page_size)
        self.session = perspective.VirtualServer(self.limits)
        self.lock = threading.Lock()
        self.used = clock()

    def handle(self, token: str, messages: list[bytes]) -> list[bytes]:
        with self.lock:
            self.used = self.clock()
            self.db.token = token
            self.responses.clear()
            for message in messages:
                self.responses.append(self.session.handle_request(message))
            return [response for response in self.responses if response]

    def close(self, token: str) -> None:
        with self.lock:
            self.db.token = token
            try:
                self.session.close()
            finally:
                if self.engine == "duckdb":
                    try:
                        self.db.close()
                    except BrokerError:
                        pass


class Sessions:
    def __init__(self, client: httpx.Client | None = None, clock=time.monotonic) -> None:
        self.client = client
        self.clock = clock
        self.items: dict[tuple[str, str], Session] = {}
        self.lock = threading.Lock()

    def sweep(self) -> None:
        cutoff = self.clock() - IDLE_SECONDS
        for key in [key for key, session in self.items.items() if session.used < cutoff]:
            self.items.pop(key, None)

    def get(self, caller: str, engine: str, session_id: str, features: dict | None = None, page_size: int | None = None) -> Session:
        with self.lock:
            self.sweep()
            key = (caller, session_id)
            if key not in self.items:
                if len(self.items) >= MAX_SESSIONS:
                    raise TooManySessions
                self.items[key] = Session(engine, session_id, self.client, self.clock, features, page_size)
            return self.items[key]

    def close(self, caller: str, session_id: str, token: str) -> bool:
        with self.lock:
            session = self.items.pop((caller, session_id), None)
        if session is None:
            return False
        session.close(token)
        return True
