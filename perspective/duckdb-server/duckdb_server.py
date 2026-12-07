import base64
import datetime as dt
import decimal
import io
import json
import os
import re
import tempfile
import threading
import time
from pathlib import Path

import duckdb
from pyarrow import ipc
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

DATA = Path(os.environ.get("PERSPECTIVE_DATA", "/data"))
SOURCES = os.environ.get("PERSPECTIVE_SOURCES")
SECRETS = os.environ.get("PERSPECTIVE_SECRETS")
EXTENSIONS = os.environ.get("PERSPECTIVE_EXTENSIONS")
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
READERS = {".parquet": "read_parquet", ".csv": "read_csv", ".json": "read_json", ".jsonl": "read_json"}
IDLE_SECONDS = 600.0
STATEMENT_SECONDS = 25.0
MAX_SESSIONS = 64
MODES = {"execute", "rows", "arrow"}


def literal(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def jsonable(value: object) -> object:
    if isinstance(value, (dt.datetime, dt.date, dt.time)):
        return value.isoformat()
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, (bytes, bytearray)):
        return bytes(value).hex()
    if isinstance(value, (list, tuple)):
        return [jsonable(item) for item in value]
    if isinstance(value, dict):
        return {str(key): jsonable(item) for key, item in value.items()}
    return value


def read_json(path: str | None, default: object) -> object:
    return json.loads(Path(path).read_text(encoding="utf-8")) if path else default


def identifier(text: object) -> str:
    if not isinstance(text, str) or not NAME.fullmatch(text):
        raise ValueError(f"{text!r} is not a name")
    return text


def option(value: object) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    return literal(str(value))


def secret_statement(secret: dict) -> str:
    options = {identifier(key): value for key, value in secret.items() if key != "name"}
    kind = identifier(options.pop("type", None))
    body = ", ".join([f"TYPE {kind}", *(f"{key} {option(value)}" for key, value in options.items())])
    return f'CREATE OR REPLACE SECRET "{identifier(secret.get("name"))}" ({body})'


def reader_of(source: dict) -> str:
    url = str(source["url"])
    kind = str(source.get("format") or "." + url.rsplit(".", 1)[-1]).lower()
    kind = kind if kind.startswith(".") else "." + kind
    if kind not in READERS:
        raise ValueError(f"{url}: the format is one of {', '.join(sorted(READERS))}")
    return f"{READERS[kind]}({literal(url)})"


def prepare(connection: duckdb.DuckDBPyConnection, secrets: list) -> None:
    if not secrets:
        return
    connection.execute("LOAD httpfs")
    if any(secret.get("provider") == "credential_chain" for secret in secrets):
        connection.execute("LOAD aws")
    for secret in secrets:
        connection.execute(secret_statement(secret))


def load_database() -> duckdb.DuckDBPyConnection:
    sources = read_json(SOURCES, {})
    secrets = read_json(SECRETS, [])
    directory = tempfile.mkdtemp(prefix="perspective-duckdb-")
    path = str(Path(directory) / "data.duckdb")
    settings = {"threads": 4, "memory_limit": "1GB", "autoinstall_known_extensions": False, "autoload_known_extensions": False}
    if EXTENSIONS:
        settings["extension_directory"] = EXTENSIONS
    writer = duckdb.connect(path, config=settings)
    prepare(writer, secrets)
    names: set[str] = set()
    for source in sorted(p for p in DATA.iterdir() if p.is_file() and p.suffix.lower() in READERS) if DATA.is_dir() else []:
        name = "".join(c if c.isalnum() else "_" for c in source.stem.lower())
        if name in names:
            continue
        names.add(name)
        writer.execute(f'CREATE TABLE "{name}" AS SELECT * FROM {READERS[source.suffix.lower()]}({literal(str(source))})')
    for source in sources.get("tables", []):
        name = identifier(source.get("name"))
        if name in names:
            raise ValueError(f"the table {name} is defined twice")
        names.add(name)
        writer.execute(f'CREATE TABLE "{name}" AS SELECT * FROM {reader_of(source)}')
    writer.close()
    connection = duckdb.connect(path, read_only=True, config=settings)
    prepare(connection, secrets)
    urls = []
    for source in sources.get("databases", []):
        connection.execute(f'ATTACH {literal(str(source["url"]))} AS "{identifier(source.get("name"))}" (READ_ONLY)')
        urls.append(str(source["url"]))
    if urls:
        connection.execute("SET allowed_paths = [" + ", ".join(literal(url) for url in urls) + "]")
    connection.execute("SET default_null_order = 'nulls_first'")
    connection.execute("SET enable_external_access = false")
    connection.execute("SET lock_configuration = true")
    return connection


database: duckdb.DuckDBPyConnection | None = None


def base() -> duckdb.DuckDBPyConnection:
    global database
    if database is None:
        database = load_database()
    return database


class Session:
    def __init__(self) -> None:
        self.connection = base().cursor()
        self.lock = threading.Lock()
        self.used = time.monotonic()

    def run(self, sql: str, mode: str) -> dict:
        with self.lock:
            self.used = time.monotonic()
            timer = threading.Timer(STATEMENT_SECONDS, self.connection.interrupt)
            timer.start()
            try:
                if mode == "execute":
                    cursor = self.connection.execute(sql)
                    description = cursor.description or []
                    return {
                        "columns": [column[0] for column in description],
                        "dtypes": [str(column[1]) for column in description],
                        "rows": [[jsonable(value) for value in row] for row in cursor.fetchall()] if description else [],
                    }
                relation = self.connection.sql(sql)
                if mode == "rows":
                    return {
                        "columns": list(relation.columns),
                        "dtypes": [str(kind) for kind in relation.dtypes],
                        "rows": [[jsonable(value) for value in row] for row in relation.fetchall()],
                    }
                table = relation.to_arrow_table()
                buffer = io.BytesIO()
                with ipc.new_stream(buffer, table.schema) as writer:
                    writer.write_table(table)
                return {"arrow": base64.b64encode(buffer.getvalue()).decode()}
            finally:
                timer.cancel()

    def close(self) -> None:
        self.connection.close()


sessions: dict[str, Session] = {}
guard = threading.Lock()


def session_for(identifier: str) -> Session:
    with guard:
        cutoff = time.monotonic() - IDLE_SECONDS
        for key in [key for key, session in sessions.items() if session.used < cutoff]:
            sessions.pop(key).close()
        if identifier not in sessions:
            if len(sessions) >= MAX_SESSIONS:
                raise OverflowError("too many sessions")
            sessions[identifier] = Session()
        return sessions[identifier]


def identifier_of(request: Request) -> str | None:
    text = request.query_params.get("session", "")
    return text if 8 <= len(text) <= 64 and all(c.isalnum() or c == "-" for c in text) else None


async def query(request: Request) -> JSONResponse:
    identifier = identifier_of(request)
    try:
        body = await request.json()
    except ValueError:
        body = None
    if identifier is None or not isinstance(body, dict) or not isinstance(body.get("sql"), str) or body.get("mode") not in MODES:
        return JSONResponse({"error": "the request is /query?session=<id> with {sql, mode}"}, status_code=400)
    try:
        session = session_for(identifier)
        return JSONResponse(await run_in_threadpool(session.run, body["sql"], body["mode"]))
    except OverflowError as error:
        return JSONResponse({"error": str(error)}, status_code=429)
    except duckdb.Error as error:
        return JSONResponse({"error": str(error)}, status_code=400)


async def close(request: Request) -> JSONResponse:
    identifier = identifier_of(request)
    with guard:
        session = sessions.pop(identifier, None) if identifier else None
    if session is not None:
        session.close()
    return JSONResponse({"closed": session is not None})


app = Starlette(routes=[Route("/query", query, methods=["POST"]), Route("/close", close, methods=["POST"])])


def reset() -> None:
    global database
    with guard:
        for session in sessions.values():
            session.close()
        sessions.clear()
        if database is not None:
            database.close()
            database = None
