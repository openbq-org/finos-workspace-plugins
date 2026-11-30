import json
import os
from collections import defaultdict
from decimal import Decimal

import broker
import duckdb
import httpx
import pytest
import server
import sqldb
import trades
from identity import identity, version_digest
from starlette.testclient import TestClient

TOKEN = "wpb_test-call-token"
BOOK = trades.build()
FIELDS = ["id", "traded", "region", "desk", "trader", "product", "currency", "quantity", "price", "notional"]


def sqlite_source(sql: str) -> dict:
    try:
        return sqldb.run(sql, sqldb.MAX_SOURCE_SQL)
    except sqldb.QueryError as error:
        return {"error": str(error)}


def duckdb_source():
    con = duckdb.connect()
    con.execute(
        "CREATE TABLE trades (id VARCHAR, traded DATE, region VARCHAR, desk VARCHAR, trader VARCHAR, product VARCHAR,"
        " currency VARCHAR, quantity INTEGER, price DOUBLE, notional DOUBLE)"
    )
    con.executemany(f"INSERT INTO trades VALUES ({', '.join('?' for _ in FIELDS)})", [[t[f] for f in FIELDS] for t in BOOK])
    con.execute("CREATE TABLE desks (desk VARCHAR, head VARCHAR, floor INTEGER)")
    columns = "SELECT column_name, data_type FROM information_schema.columns WHERE table_name = ? ORDER BY ordinal_position"

    def run(sql: str) -> dict:
        if not sql.strip():
            tables = [{"name": t, "columns": [{"name": n, "type": k} for n, k in con.execute(columns, [t]).fetchall()]} for t in ("trades", "desks")]
            return {"schema": {"engine": f"DuckDB {duckdb.__version__}", "tables": tables}}
        try:
            cursor = con.execute(sql)
            found = cursor.fetchmany(sqldb.MAX_ROWS + 1)
        except duckdb.Error as error:
            return {"error": str(error)}
        return {"columns": [{"name": d[0], "type": str(d[1])} for d in cursor.description], "rows": [list(r) for r in found[: sqldb.MAX_ROWS]], "truncated": len(found) > sqldb.MAX_ROWS}

    return run


def postgres_source(dsn: str):
    import psycopg

    con = psycopg.connect(dsn, autocommit=True)
    con.execute("DROP TABLE IF EXISTS trades, desks")
    con.execute(
        "CREATE TABLE trades (id TEXT, traded DATE, region TEXT, desk TEXT, trader TEXT, product TEXT,"
        " currency TEXT, quantity INTEGER, price DOUBLE PRECISION, notional DOUBLE PRECISION)"
    )
    with con.cursor() as cursor, cursor.copy(f"COPY trades ({', '.join(FIELDS)}) FROM STDIN") as copy:
        for t in BOOK:
            copy.write_row([t[f] for f in FIELDS])
    con.execute("CREATE TABLE desks (desk TEXT, head TEXT, floor INTEGER)")
    columns = "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = %s ORDER BY ordinal_position"
    engine = con.execute("SHOW server_version").fetchone()[0]

    def value(v):
        return float(v) if isinstance(v, Decimal) else v

    def run(sql: str) -> dict:
        if not sql.strip():
            tables = [{"name": t, "schema": "public", "columns": [{"name": n, "type": k} for n, k in con.execute(columns, [t]).fetchall()]} for t in ("trades", "desks")]
            return {"schema": {"engine": f"PostgreSQL {engine}", "tables": tables}}
        try:
            cursor = con.execute(sql)
            found = cursor.fetchmany(sqldb.MAX_ROWS + 1)
        except psycopg.Error as error:
            return {"error": str(error)}
        return {"columns": [{"name": d.name, "type": d.type_display} for d in cursor.description], "rows": [[value(v) for v in r] for r in found[: sqldb.MAX_ROWS]], "truncated": len(found) > sqldb.MAX_ROWS}

    return run


SOURCES = {"sqlite": sqlite_source, "duckdb": duckdb_source()}
if os.environ.get("AG_GRID_TEST_POSTGRES"):
    SOURCES["postgres"] = postgres_source(os.environ["AG_GRID_TEST_POSTGRES"])


def stand_in(seen: list, source=sqlite_source):
    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        assert request.url.path == "/internal/plugin-broker/data/sql"
        if request.headers.get("x-workspace-call") != TOKEN:
            return httpx.Response(403, json={"detail": {"code": "invalid_token", "message": "the call token is not valid"}})
        assert request.headers["origin"] == broker.ORIGIN
        call = json.loads(request.content)
        assert set(call) == {"path", "method", "query", "body"}
        assert (call["path"], call["method"]) == ("/sql", "POST")
        body = json.loads(json.dumps(source(call["body"]["sql"]), default=str))
        return httpx.Response(200, json={"status": 200, "content_type": "application/json", "body": body})

    return handle


def app_on(seen: list, source) -> TestClient:
    return TestClient(server.create_app({"plugin": "ag-grid"}, client_factory=lambda: httpx.Client(transport=httpx.MockTransport(stand_in(seen, source)))))


@pytest.fixture
def seen() -> list:
    return []


@pytest.fixture(params=sorted(SOURCES))
def client(request, seen) -> TestClient:
    return app_on(seen, SOURCES[request.param])


@pytest.fixture
def sqlite_client(seen) -> TestClient:
    return app_on(seen, sqlite_source)


def call(client: TestClient, route: str, token: str = TOKEN, **args) -> dict:
    response = client.post(f"/.workspace/routes/{route}", json={"args": args, "widget": {"id": "ssrm", "instanceId": "card"}, "caller": {}}, headers={"X-Workspace-Call": token})
    assert response.status_code == 200, response.text
    return response.json()


def request(**extra) -> str:
    base = {"startRow": 0, "endRow": 10, "rowGroupCols": [], "valueCols": [], "pivotCols": [], "pivotMode": False, "groupKeys": [], "filterModel": {}, "sortModel": []}
    return json.dumps({**base, **extra})


def rows(client: TestClient, **extra) -> dict:
    answer = call(client, "ssrm_rows", table="trades", request=request(**extra))
    assert "error" not in answer, answer
    return answer


def test_the_backend_answers_as_the_package_it_was_built_from(tmp_path):
    (tmp_path / "plugin.json").write_text(json.dumps({"id": "ag-grid", "version": "9.9.9"}), encoding="utf-8")
    (tmp_path / "backend").mkdir()
    (tmp_path / "backend" / "app.py").write_text("x = 1\n", encoding="utf-8")
    about = identity(tmp_path)
    assert about == {"plugin": "ag-grid", "version": "9.9.9", "digest": version_digest(tmp_path), "protocol": 1}
    (tmp_path / "backend" / "app.py").write_text("x = 2\n", encoding="utf-8")
    assert identity(tmp_path)["digest"] != about["digest"]
    app = TestClient(server.create_app(about, client_factory=lambda: httpx.Client(transport=httpx.MockTransport(stand_in([])))))
    assert app.get("/.workspace/identity").json() == about
    assert app.get("/.workspace/health").json() == {"ok": True}
    assert app.post("/.workspace/routes/nothing", json={"args": {}}, headers={"X-Workspace-Call": TOKEN}).status_code == 404
    assert app.post("/.workspace/routes/ssrm_rows", json={"args": {}}).status_code == 400


def test_the_columns_of_a_table_with_their_kinds(client):
    answer = call(client, "ssrm_columns", table="trades")
    kinds = {c["name"]: c["kind"] for c in answer["columns"]}
    assert list(kinds) == ["id", "traded", "region", "desk", "trader", "product", "currency", "quantity", "price", "notional"]
    assert (kinds["id"], kinds["traded"], kinds["quantity"], kinds["price"], kinds["notional"]) == ("text", "date", "number", "number", "number")
    assert answer["engine"].startswith(("SQLite", "DuckDB", "PostgreSQL"))
    assert "no table" in call(client, "ssrm_columns", table="positions")["error"]


def test_pages_sorted_by_any_column_never_overlap_and_match_the_book(client):
    top = rows(client, sortModel=[{"colId": "notional", "sort": "desc"}])
    assert top["rowCount"] == len(BOOK)
    assert [r["notional"] for r in top["rows"]] == sorted((t["notional"] for t in BOOK), reverse=True)[:10]
    first = rows(client, startRow=0, endRow=25, sortModel=[{"colId": "desk", "sort": "asc"}])["rows"]
    second = rows(client, startRow=25, endRow=50, sortModel=[{"colId": "desk", "sort": "asc"}])["rows"]
    both = rows(client, startRow=0, endRow=50, sortModel=[{"colId": "desk", "sort": "asc"}])["rows"]
    assert [r["id"] for r in first + second] == [r["id"] for r in both]
    assert len({r["id"] for r in both}) == 50


def test_column_filters_of_every_kind(client):
    def count(**filters) -> int:
        return rows(client, filterModel=filters)["rowCount"]

    assert count(desk={"filterType": "text", "type": "contains", "filter": "RAT"}) == sum(t["desk"] == "Rates" for t in BOOK)
    assert count(desk={"filterType": "text", "type": "equals", "filter": "fx"}) == sum(t["desk"] == "FX" for t in BOOK)
    assert count(price={"filterType": "number", "type": "greaterThan", "filter": "200"}) == sum(t["price"] > 200 for t in BOOK)
    assert count(price={"filterType": "number", "type": "inRange", "filter": 10, "filterTo": 20}) == sum(10 <= t["price"] <= 20 for t in BOOK)
    march = {"filterType": "date", "type": "inRange", "dateFrom": "2026-03-01 00:00:00", "dateTo": "2026-03-31 00:00:00"}
    assert count(traded=march) == sum("2026-03-01" <= t["traded"] <= "2026-03-31" for t in BOOK)
    assert count(region={"filterType": "set", "values": ["EMEA", "APAC"]}) == sum(t["region"] in ("EMEA", "APAC") for t in BOOK)
    either = {"filterType": "text", "operator": "OR", "conditions": [{"filterType": "text", "type": "equals", "filter": "FX"}, {"filterType": "text", "type": "equals", "filter": "Credit"}]}
    assert count(desk=either) == sum(t["desk"] in ("FX", "Credit") for t in BOOK)
    assert count(trader={"filterType": "text", "type": "equals", "filter": "x' OR '1'='1"}) == 0
    assert count(trader={"filterType": "text", "type": "contains", "filter": "O'Brien%_"}) == 0


def test_the_advanced_filter(client):
    model = {
        "filterType": "join",
        "type": "AND",
        "conditions": [
            {"filterType": "text", "colId": "desk", "type": "equals", "filter": "Rates"},
            {"filterType": "join", "type": "OR", "conditions": [{"filterType": "number", "colId": "quantity", "type": "lessThan", "filter": 1000}, {"filterType": "text", "colId": "region", "type": "equals", "filter": "APAC"}]},
        ],
    }
    expected = sum(t["desk"] == "Rates" and (t["quantity"] < 1000 or t["region"] == "APAC") for t in BOOK)
    assert rows(client, filterModel=model)["rowCount"] == expected


def test_row_groups_with_aggregates_and_their_children(client):
    sums: dict = defaultdict(float)
    for t in BOOK:
        sums[t["desk"]] += t["notional"]
    groups = rows(client, rowGroupCols=[{"field": "desk"}], valueCols=[{"field": "notional", "aggFunc": "sum"}, {"field": "price", "aggFunc": "avg"}])
    assert groups["rowCount"] == 5
    assert {g["desk"]: round(g["notional"], 2) for g in groups["rows"]} == {d: round(s, 2) for d, s in sums.items()}
    regions = rows(client, rowGroupCols=[{"field": "desk"}, {"field": "region"}], groupKeys=["Rates"], valueCols=[{"field": "quantity", "aggFunc": "max"}])
    assert {g["region"]: g["quantity"] for g in regions["rows"]} == {r: max(t["quantity"] for t in BOOK if t["desk"] == "Rates" and t["region"] == r) for r in ("EMEA", "APAC", "Americas")}
    leaves = rows(client, rowGroupCols=[{"field": "desk"}], groupKeys=["Rates"], endRow=100)
    assert leaves["rowCount"] == sum(t["desk"] == "Rates" for t in BOOK) and all(r["desk"] == "Rates" for r in leaves["rows"])


def test_a_pivot_makes_a_column_for_each_value(client):
    pivot = rows(client, pivotMode=True, rowGroupCols=[{"field": "desk"}], pivotCols=[{"field": "region"}], valueCols=[{"field": "notional", "aggFunc": "sum"}])
    assert pivot["pivotResultFields"] == ["APAC|notional", "Americas|notional", "EMEA|notional"]
    fx = next(r for r in pivot["rows"] if r["desk"] == "FX")
    assert round(fx["EMEA|notional"], 2) == round(sum(t["notional"] for t in BOOK if t["desk"] == "FX" and t["region"] == "EMEA"), 2)
    below = rows(client, pivotMode=True, rowGroupCols=[{"field": "desk"}], groupKeys=["Rates"], pivotCols=[{"field": "region"}], valueCols=[{"field": "notional", "aggFunc": "sum"}])
    assert (below["rows"], below["rowCount"], below["pivotResultFields"]) == ([], 0, pivot["pivotResultFields"])
    total = rows(client, pivotMode=True, pivotCols=[{"field": "region"}], valueCols=[{"field": "notional", "aggFunc": "sum"}])
    assert total["rowCount"] == 1 and round(total["rows"][0]["APAC|notional"], 2) == round(sum(t["notional"] for t in BOOK if t["region"] == "APAC"), 2)


def test_requests_that_make_no_sense_are_answered_in_words(client):
    refused = {
        "unknown column": request(filterModel={"nothing": {"filterType": "text", "type": "equals", "filter": "x"}}),
        "sum of text": request(rowGroupCols=[{"field": "region"}], valueCols=[{"field": "desk", "aggFunc": "sum"}]),
        "too many pivot values": request(pivotMode=True, pivotCols=[{"field": "id"}], valueCols=[{"field": "notional", "aggFunc": "sum"}]),
        "too many rows": request(startRow=0, endRow=5000),
        "a list as the filter": request(filterModel=["desk"]),
        "a text as a number": request(filterModel={"price": {"filterType": "number", "type": "equals", "filter": "ten"}}),
        "not JSON": "{",
    }
    for name, body in refused.items():
        answer = call(client, "ssrm_rows", table="trades", request=body)
        assert isinstance(answer.get("error"), str), name
    assert "no table" in call(client, "ssrm_rows", table="nothing", request=request())["error"]


def test_the_sql_widget_reads_the_schema_and_runs_a_query(sqlite_client):
    client = sqlite_client
    schema = call(client, "sql_schema")["schema"]
    assert {t["name"] for t in schema["tables"]} == {"trades", "desks"}
    answer = call(client, "sql_query", sql="SELECT desk, COUNT(*) AS n FROM trades GROUP BY desk ORDER BY desk")
    assert [c["name"] for c in answer["columns"]] == ["desk", "n"]
    assert answer["rows"] == [[d, sum(t["desk"] == d for t in BOOK)] for d in sorted({t["desk"] for t in BOOK})]
    assert "not authorized" in call(client, "sql_query", sql="DELETE FROM trades")["error"]
    assert client.post("/.workspace/routes/sql_query", json={"args": {"sql": ""}}, headers={"X-Workspace-Call": TOKEN}).status_code == 400


def test_a_refusal_of_the_broker_reaches_the_card_as_words(sqlite_client, seen):
    client = sqlite_client
    answer = call(client, "sql_schema", token="wpb_another-token")
    assert answer == {"error": "The sql data source could not be read: the call token is not valid."}
    assert seen[-1].headers["x-workspace-call"] == "wpb_another-token"


def test_the_manifest_declares_the_routes_the_backend_serves_and_the_widgets_that_call_them():
    from pathlib import Path

    manifest = json.loads((Path(__file__).resolve().parents[2] / "src" / "plugin.json").read_text(encoding="utf-8"))
    declared = {route["id"]: route for route in manifest["server"]["backend"]["routes"]}
    assert set(declared) == set(server.ROUTES)
    assert [source["id"] for source in manifest["dataSources"]] == [broker.DATA_SOURCE]
    for widget in manifest["contributes"]["widgets"]:
        routes = widget.get("server", {}).get("routes", [])
        assert set(routes) <= set(declared), widget["id"]
        assert bool(routes) == ("core:backend:call" in widget["permissions"]), widget["id"]
    assert declared["sql_query"]["args"]["sql"]["maxLength"] == server.MAX_SQL
