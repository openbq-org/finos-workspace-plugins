import json
import sys
import time
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from starlette.testclient import TestClient

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

import market  # noqa: E402
import schemas  # noqa: E402
import perspective_server  # noqa: E402
import server  # noqa: E402
import make_ticks  # noqa: E402

WIDGETS = schemas.manifest()["contributes"]["widgets"]


@pytest.fixture(scope="module")
def client():
    return TestClient(server.app)


def handles() -> dict:
    return {h["type"]: h for w in WIDGETS for h in w["handles"]}


def test_every_widget_is_handled_by_the_plugin_and_its_definition_is_valid(client):
    widgets = client.get("/widgets.json").json()
    kinds = handles()
    assert widgets
    for widget in widgets.values():
        assert widget["type"] in kinds, widget["name"]
        definition = widget["data"][widget["type"]]
        problems = list(Draft202012Validator(kinds[widget["type"]]["definition"]).iter_errors(definition))
        assert not problems, f"{widget['name']}: {problems[0].message}"
    assert {w["type"] for w in widgets.values()} == set(kinds)


def test_the_trades_answer_is_two_tables_and_a_join(client):
    body = client.get("/perspective/trades").json()
    assert set(body["tables"]) == {"trades", "securities"}
    assert body["tables"]["trades"]["index"] == "trade_id"
    assert len(body["tables"]["trades"]["rows"]) == market.TRADE_COUNT
    assert body["joins"][0] == server.JOIN
    assert {row["symbol"] for row in body["tables"]["trades"]["rows"]} <= {row["symbol"] for row in body["tables"]["securities"]["rows"]}


def test_a_selection_narrows_the_trades(client):
    everything = client.post("/perspective/trades/selected", json={}).json()["tables"]["trades"]["rows"]
    chosen = client.post("/perspective/trades/selected", json={"selection": json.dumps({"filters": [["desk", "==", "Delta One"], ["side", "in", ["BUY"]]]})}).json()
    rows = chosen["tables"]["trades"]["rows"]
    assert rows and len(rows) < len(everything)
    assert all(row["desk"] == "Delta One" and row["side"] == "BUY" for row in rows)
    assert client.post("/perspective/trades/selected", json={"selection": "{not json"}).json()["tables"]["trades"]["rows"] == everything


def test_the_watchlist_snapshot_then_ticks_with_removals_and_joins():
    rows = market.watchlist()
    import random

    rng = random.Random(1)
    seen = set()
    for tick in range(1, 25):
        for message in market.step(rows, rng, tick):
            seen.add(message["op"])
            if message["op"] == "remove":
                assert all(symbol not in rows for symbol in message["ids"])
    assert seen == {"upsert", "remove"}
    assert len(rows) >= 5


def test_the_quote_stream_starts_with_a_snapshot(client):
    with client.websocket_connect("/perspective/quotes/stream") as socket:
        first = json.loads(socket.receive_text())
        assert first["op"] == "snapshot" and len(first["rows"]) == len(market.SECURITIES)
        second = json.loads(socket.receive_text())
        assert second["op"] == "upsert"


def test_the_order_book_fills_in_place_takes_new_orders_and_drops_filled_ones():
    import random
    from datetime import datetime, timedelta, timezone

    start = datetime(2026, 11, 25, 15, 0, tzinfo=timezone.utc)
    book = market.Orders(random.Random(7), count=2000, now=start)
    tables = book.snapshot()["tables"]
    orders = tables["orders"]["rows"]
    assert len(orders) == 2000
    assert {row["status"] for row in orders} == {"New", "Partially filled", "Filled"}
    assert all(row["filled"] <= row["quantity"] and row["notional"] == round(row["filled"] * row["limit_price"], 2) for row in orders)
    assert tables["orders"]["index"] == "order_id" and "limit" not in tables["orders"]
    assert tables["executions"]["limit"] == market.EXECUTION_LIMIT and "index" not in tables["executions"]
    assert len(tables["executions"]["rows"]) == market.EXECUTION_LIMIT
    ids = {row["order_id"] for row in orders}
    ops = set()
    for tick in range(60):
        messages = book.step(start + timedelta(seconds=tick * 0.25))
        assert [(message["op"], message["table"]) for message in messages[:2]] == [("upsert", "orders"), ("upsert", "executions")]
        upserts = messages[0]["rows"]
        assert len({row["order_id"] for row in upserts}) == len(upserts) >= market.FILLS_PER_TICK
        executions = messages[1]["rows"]
        assert len(executions) == market.FILLS_PER_TICK
        assert all(execution["shares"] > 0 and execution["notional"] == round(execution["shares"] * execution["price"], 2) for execution in executions)
        ops |= {message["op"] for message in messages}
        for message in messages[2:]:
            assert (message["op"], message["table"]) == ("remove", "orders") and all(order_id not in book.rows for order_id in message["ids"])
        assert 1900 <= len(book.rows) <= 2100
    assert ops == {"upsert", "remove"}
    assert max(book.rows) > max(ids)
    assert set(book.working) == {order_id for order_id, row in book.rows.items() if row["status"] != "Filled"}
    assert len(book.executions) == market.EXECUTION_LIMIT


def test_the_order_endpoint_and_stream_share_one_live_book(client):
    with TestClient(server.app) as live:
        tables = live.get("/perspective/orders").json()["tables"]
        assert len(tables["orders"]["rows"]) == market.ORDER_COUNT
        assert {"order_id", "symbol", "sector", "desk", "side", "quantity", "filled", "limit_price", "notional", "status", "updated_at"} <= set(tables["orders"]["rows"][0])
        assert {"exec_id", "order_id", "symbol", "sector", "desk", "side", "shares", "price", "notional", "executed_at"} <= set(tables["executions"]["rows"][0])
        with live.websocket_connect("/perspective/orders/stream") as socket:
            first = json.loads(socket.receive_text())
            second = json.loads(socket.receive_text())
            assert (first["op"], first["table"]) == ("upsert", "orders") and len(first["rows"]) >= market.FILLS_PER_TICK
            assert (second["op"], second["table"]) == ("upsert", "executions")


def test_the_tick_widgets_name_their_engine_and_table_and_their_endpoint_answers_nothing(client):
    widgets = client.get("/widgets.json").json()
    for key, engine, table in [("perspective_ticks", "duckdb", "data.ticks"), ("perspective_ticks_clickhouse", "clickhouse", "ticks")]:
        widget = widgets[key]
        assert widget["type"] == "perspective-virtual"
        assert widget["data"]["perspective-virtual"]["engine"] == engine
        assert widget["data"]["perspective-virtual"]["table"] == table
        assert widget["data"]["perspective-virtual"]["pageSize"] == 500
        assert widget["data"]["perspective-virtual"]["features"] == {"group_rollup_mode": ["rollup", "flat"]}
        assert client.get(widget["endpoint"]).json() == {}


def test_the_generator_writes_the_ticks_table_the_widget_reads(tmp_path):
    import duckdb

    make_ticks.write(tmp_path / "ticks.parquet", 5000)
    connection = duckdb.connect()
    described = {row[0]: row[1] for row in connection.execute(f"DESCRIBE SELECT * FROM '{tmp_path / 'ticks.parquet'}'").fetchall()}
    assert described == {
        "tick_id": "INTEGER",
        "symbol": "VARCHAR",
        "exchange": "VARCHAR",
        "side": "VARCHAR",
        "size": "INTEGER",
        "price": "DOUBLE",
        "notional": "DOUBLE",
        "traded_at": "TIMESTAMP",
        "trade_date": "DATE",
    }
    assert connection.execute(f"SELECT count(*), count(DISTINCT symbol) FROM '{tmp_path / 'ticks.parquet'}'").fetchone() == (5000, len(market.SECURITIES))
    row = connection.execute(f"SELECT min(price), max(price), min(size), max(size) FROM '{tmp_path / 'ticks.parquet'}'").fetchone()
    assert 0 < row[0] < row[1] and row[2] == 100 and row[3] == 5000


def test_the_perspective_server_widget_names_its_table_and_its_endpoint_issues_a_token_for_the_user(client):
    widget = client.get("/widgets.json").json()["perspective_server"]
    assert widget["type"] == "perspective-websocket"
    assert widget["data"]["perspective-websocket"]["table"] == "trades"
    assert client.get(widget["endpoint"]).status_code == 401
    answer = client.get(widget["endpoint"], headers={"X-Workspace-User": "someone@example.com"}).json()
    base, token = answer["url"].split("/perspective/ws?token=")
    assert base == perspective_server.PUBLIC
    assert perspective_server.valid(token, time.time())


def test_a_token_is_refused_when_it_is_changed_expired_or_not_one(client):
    token = perspective_server.issue("someone@example.com", 1000)
    assert perspective_server.valid(token, 1000)
    assert not perspective_server.valid(token, 1000 + perspective_server.TOKEN_SECONDS)
    assert not perspective_server.valid(token[:-4] + "AAAA", 1000)
    assert not perspective_server.valid("not a token", 1000)
    assert not perspective_server.valid("", 1000)


def test_the_socket_refuses_a_missing_or_bad_token_and_hosts_the_table_for_a_good_one(client):
    from starlette.websockets import WebSocketDisconnect

    for query in ("", "?token=nonsense"):
        with pytest.raises(WebSocketDisconnect) as refused:
            with client.websocket_connect(f"/perspective/ws{query}"):
                pass
        assert refused.value.code == 1008
    token = perspective_server.issue("someone@example.com", time.time())
    with client.websocket_connect(f"/perspective/ws?token={token}") as socket:
        socket.close()
    assert perspective_server.table.size() >= market.TRADE_COUNT
    assert set(perspective_server.table.schema()) == set(perspective_server.SCHEMA)


def test_the_selection_parameter_says_its_format(client):
    param = client.get("/widgets.json").json()["perspective_selected"]["params"][0]
    assert param["paramName"] == "selection"
    filters = json.loads(param["description"].split("JSON text: ", 1)[1].split("}. ", 1)[0] + "}")
    assert filters == {"filters": [["desk", "==", "Delta One"]]}
    rows = server.selected(market.trades(), json.dumps(filters))
    assert rows and all(row["desk"] == "Delta One" for row in rows)
