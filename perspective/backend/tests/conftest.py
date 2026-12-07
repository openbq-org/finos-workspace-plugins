import base64
import datetime as dt
import importlib.util
import json
import os
import random
import sys
import urllib.parse
from pathlib import Path

import duckdb
import httpx
import perspective
import pytest
from starlette.testclient import TestClient

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))


def load_duckdb_server():
    spec = importlib.util.spec_from_file_location("duckdb_server", BACKEND.parent / "duckdb-server" / "duckdb_server.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["duckdb_server"] = module
    spec.loader.exec_module(module)
    return module


duckdb_server = load_duckdb_server()

import broker  # noqa: E402
import server  # noqa: E402
from identity import identity  # noqa: E402
from sessions import Sessions  # noqa: E402

CLICKHOUSE_URL = os.environ.get("PERSPECTIVE_TEST_CLICKHOUSE")

SYMBOLS = ["AAPL", "MSFT", "JPM", "XOM", "PFE"]
DESKS = ["Cash", "Program", None, "Delta One"]


def make_rows(count: int = 300) -> list[tuple]:
    rng = random.Random(20261126)
    rows = []
    for i in range(count):
        rows.append(
            (
                i,
                rng.choice(SYMBOLS),
                rng.choice(DESKS),
                "BUY" if rng.random() < 0.5 else "SELL",
                rng.randint(1, 50) * 100,
                round(rng.uniform(20, 600), 2),
                dt.datetime(2026, 11, 24, 14, 30) + dt.timedelta(seconds=i * 1500),
            )
        )
    return rows


ROWS = make_rows()
COLUMNS = ["id", "symbol", "desk", "side", "quantity", "price", "traded_at"]


@pytest.fixture(scope="session")
def data_directory(tmp_path_factory) -> Path:
    directory = tmp_path_factory.mktemp("data")
    connection = duckdb.connect()
    connection.execute("CREATE TABLE trades (id INTEGER, symbol VARCHAR, desk VARCHAR, side VARCHAR, quantity INTEGER, price DOUBLE, traded_at TIMESTAMP)")
    connection.executemany("INSERT INTO trades VALUES (?, ?, ?, ?, ?, ?, ?)", ROWS)
    connection.execute(f"COPY trades TO '{directory / 'trades.parquet'}' (FORMAT parquet)")
    connection.close()
    return directory


@pytest.fixture(scope="session")
def clickhouse_ready() -> httpx.Client:
    if not CLICKHOUSE_URL:
        pytest.skip("set PERSPECTIVE_TEST_CLICKHOUSE to the URL of a ClickHouse the tests may change")
    parts = urllib.parse.urlsplit(CLICKHOUSE_URL)
    client = httpx.Client(base_url=f"{parts.scheme}://{parts.hostname}:{parts.port}", headers={"X-ClickHouse-User": parts.username or "default", "X-ClickHouse-Key": parts.password or ""}, timeout=60)

    def run(sql: str) -> None:
        response = client.post("/", params={"query": sql})
        assert response.status_code == 200, response.text

    run("DROP TABLE IF EXISTS default.trades")
    run("CREATE TABLE default.trades (id Int32, symbol String, desk Nullable(String), side String, quantity Int32, price Float64, traded_at DateTime) ENGINE = MergeTree ORDER BY id")
    values = ", ".join(
        "({}, {}, {}, {}, {}, {}, '{}')".format(
            row[0], repr(row[1]), "NULL" if row[2] is None else repr(row[2]), repr(row[3]), row[4], row[5], row[6].strftime("%Y-%m-%d %H:%M:%S")
        )
        for row in ROWS
    )
    run(f"INSERT INTO default.trades VALUES {values}")
    return client


def fake_broker(gateways: dict[str, httpx.Client | TestClient], calls: list) -> httpx.Client:
    def handle(request: httpx.Request) -> httpx.Response:
        assert request.headers["x-workspace-call"]
        assert request.headers["origin"]
        source = request.url.path.rsplit("/", 1)[1]
        body = json.loads(request.content)
        assert set(body) == {"path", "method", "query", "body"}
        calls.append((source, body["method"], body["path"]))
        target = gateways[source]
        upstream = target.request(body["method"], body["path"], params=body["query"], json=body["body"] if body["method"] == "POST" and body["body"] is not None else None)
        kind = upstream.headers.get("content-type", "").split(";")[0].strip().lower()
        content = upstream.json() if kind == "application/json" and upstream.content else upstream.text
        return httpx.Response(200, json={"status": upstream.status_code, "content_type": kind, "body": content})

    return httpx.Client(transport=httpx.MockTransport(handle))


@pytest.fixture
def package(tmp_path):
    files = {"plugin.json": json.dumps({"id": "perspective", "version": "1.2.3"}).encode(), "entry.js": b"export default {}", "backend/server.py": b"print('x')"}
    for name, content in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    return tmp_path, files


@pytest.fixture
def world(data_directory, monkeypatch):
    monkeypatch.setattr(duckdb_server, "DATA", data_directory)
    duckdb_server.reset()
    calls: list = []
    gateways = {"duckdb": TestClient(duckdb_server.app)}
    if CLICKHOUSE_URL:
        gateways["clickhouse"] = httpx.Client(base_url=f"http://{urllib.parse.urlsplit(CLICKHOUSE_URL).netloc.split('@')[-1]}", headers={"X-ClickHouse-User": urllib.parse.urlsplit(CLICKHOUSE_URL).username or "default", "X-ClickHouse-Key": urllib.parse.urlsplit(CLICKHOUSE_URL).password or ""}, timeout=60)
    sessions = Sessions(client=fake_broker(gateways, calls))
    app = TestClient(server.create_app({"plugin": "perspective", "version": "0", "digest": "x", "protocol": 1}, server.build_routes(sessions)))
    yield app, sessions, calls
    duckdb_server.reset()


class Connection:
    def __init__(self, app: TestClient, engine: str, session_id: str, token: str = "token-1", caller: str = "caller-1", extra: dict | None = None) -> None:
        self.extra = extra or {}
        self.app = app
        self.engine = engine
        self.session_id = session_id
        self.token = token
        self.caller = caller
        self.client = perspective.Client(self.send)

    def post(self, route: str, args: dict, token: str | None = None):
        return self.app.post(
            f"/.workspace/routes/{route}",
            json={"args": args, "widget": {"id": "virtual", "instanceId": "w"}, "caller": {"id": self.caller}},
            headers={"X-Workspace-Call": self.token if token is None else token},
        )

    def send(self, message: bytes) -> None:
        answer = self.post("request", {"engine": self.engine, "session": self.session_id, **self.extra, "messages": json.dumps([base64.b64encode(message).decode()])})
        assert answer.status_code == 200, answer.text
        for encoded in answer.json()["messages"]:
            self.client.handle_response(base64.b64decode(encoded))

    def close(self):
        return self.post("close", {"engine": self.engine, "session": self.session_id})


@pytest.fixture(params=["duckdb", "clickhouse"])
def connection(request, world):
    app, _sessions, _calls = world
    if request.param == "clickhouse":
        request.getfixturevalue("clickhouse_ready")
    session = Connection(app, request.param, f"session-{request.param}-1234")
    yield session
    session.close()


def table_name(connection: Connection) -> str:
    names = connection.client.get_hosted_table_names()
    return next(name for name in names if name.endswith("trades"))
