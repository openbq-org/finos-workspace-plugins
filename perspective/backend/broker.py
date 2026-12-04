import base64
import datetime as dt
import io
import os
from dataclasses import dataclass

import httpx
from pyarrow import ipc

API = os.environ.get("PERSPECTIVE_API", "http://backend:8000")
ORIGIN = os.environ.get("PERSPECTIVE_ORIGIN", "http://localhost:1420")
CALL_HEADER = "X-Workspace-Call"
BROKER_SECONDS = 35.0


class BrokerError(Exception):
    ...


class Broker:
    def __init__(self, source: str, client: httpx.Client | None = None) -> None:
        self.source = source
        self.token = ""
        self.client = client or httpx.Client(timeout=BROKER_SECONDS)

    def read(self, path: str, method: str = "GET", query: dict | None = None, body: object = None) -> object:
        response = self.client.post(
            f"{API}/internal/plugin-broker/data/{self.source}",
            headers={CALL_HEADER: self.token, "Origin": ORIGIN},
            json={"path": path, "method": method, "query": query or {}, "body": body},
        )
        if response.status_code != 200:
            detail = response.json().get("detail") if response.headers.get("content-type", "").startswith("application/json") else None
            message = detail.get("message") if isinstance(detail, dict) else detail
            raise BrokerError(f"The data source {self.source} could not be read: {message or response.status_code}")
        answer = response.json()
        if not 200 <= answer["status"] < 300:
            raise BrokerError(f"The data source {self.source} answered {answer['status']}: {answer['body']}")
        return answer["body"]


def clickhouse_value(value: object, kind: str) -> object:
    if value is None:
        return None
    base = kind
    while base.startswith(("Nullable(", "LowCardinality(")):
        base = base[base.index("(") + 1 : -1]
    if base.startswith("DateTime"):
        return dt.datetime.strptime(value[:19], "%Y-%m-%d %H:%M:%S")
    if base.startswith("Date"):
        return dt.date.fromisoformat(value)
    return value


@dataclass
class ClickhouseResult:
    result_rows: list[tuple]
    column_names: list[str]
    column_types: list[str]


CLICKHOUSE_SETTINGS = {"prefer_column_name_to_alias": "1"}


class ClickhouseBrokerDb(Broker):
    def query(self, sql: str) -> ClickhouseResult:
        answer = self.read("/", "GET", {"query": sql, "default_format": "JSONCompact", **CLICKHOUSE_SETTINGS})
        names = [column["name"] for column in answer["meta"]]
        types = [column["type"] for column in answer["meta"]]
        rows = [tuple(clickhouse_value(value, kind) for value, kind in zip(row, types, strict=True)) for row in answer["data"]]
        return ClickhouseResult(rows, names, types)

    def command(self, sql: str) -> None:
        self.read("/", "POST", {"query": sql, **CLICKHOUSE_SETTINGS})


def duckdb_value(value: object, kind: str) -> object:
    if value is None:
        return None
    base = kind.upper()
    if base.startswith("TIMESTAMP"):
        return dt.datetime.fromisoformat(value)
    if base == "DATE":
        return dt.date.fromisoformat(value)
    return value


class Executed:
    def __init__(self, answer: dict) -> None:
        self.answer = answer

    def fetchall(self) -> list[tuple]:
        return [tuple(duckdb_value(value, kind) for value, kind in zip(row, self.answer["dtypes"], strict=True)) for row in self.answer["rows"]]


class DuckDBRelation:
    def __init__(self, db: "DuckDBBrokerDb", sql: str) -> None:
        self.db = db
        self.query = sql
        self.answer: dict | None = None

    def rows(self) -> dict:
        if self.answer is None:
            self.answer = self.db.call(self.query, "rows")
        return self.answer

    def fetchall(self) -> list[tuple]:
        answer = self.rows()
        return [tuple(duckdb_value(value, kind) for value, kind in zip(row, answer["dtypes"], strict=True)) for row in answer["rows"]]

    @property
    def columns(self) -> list[str]:
        return self.rows()["columns"]

    @property
    def dtypes(self) -> list[str]:
        return self.rows()["dtypes"]

    def to_arrow_table(self):
        answer = self.db.call(self.query, "arrow")
        return ipc.open_stream(io.BytesIO(base64.b64decode(answer["arrow"]))).read_all()


class DuckDBBrokerDb(Broker):
    def __init__(self, source: str, session: str, client: httpx.Client | None = None) -> None:
        super().__init__(source, client)
        self.session = session

    def call(self, sql: str, mode: str) -> dict:
        return self.read("/query", "POST", {"session": self.session}, {"sql": sql, "mode": mode})

    def execute(self, sql: str) -> "Executed":
        return Executed(self.call(sql, "execute"))

    def sql(self, sql: str) -> DuckDBRelation:
        return DuckDBRelation(self, sql)

    def close(self) -> None:
        self.read("/close", "POST", {"session": self.session}, {})
