import base64
import json
import sys
from datetime import date
from pathlib import Path

import pytest
from starlette.testclient import TestClient

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

import chart_types  # noqa: E402
import geo  # noqa: E402
import instruments  # noqa: E402
import positions  # noqa: E402
import server  # noqa: E402
import trades  # noqa: E402

MANIFEST = BACKEND.parent / "src" / "plugin.json"


@pytest.fixture
def client():
    return TestClient(server.app)


def params(widget: dict) -> dict:
    return {p["paramName"]: p["value"] for p in widget.get("params", [])}


def handles() -> dict:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    return {h["type"]: h for w in manifest["contributes"]["widgets"] for h in w.get("handles", [])}


def call(client, widget: dict, **body):
    if widget.get("method") == "POST":
        sent = {k: v for k, v in {**params(widget), **body}.items() if v != ""}
        answer = client.post(widget["endpoint"], json=sent) if sent else client.post(widget["endpoint"])
    else:
        answer = client.get(widget["endpoint"], params=params(widget))
    assert answer.status_code == 200, widget["endpoint"]
    mime = answer.headers.get("content-type", "").split(";", 1)[0]
    if "json" not in mime:
        return {"file": {
            "name": widget["endpoint"].rsplit("/", 1)[-1],
            "mime": mime,
            "base64": base64.b64encode(answer.content).decode("ascii"),
        }}
    return answer.json()


def request(**extra) -> dict:
    base = {
        "startRow": 0,
        "endRow": 100,
        "rowGroupCols": [],
        "valueCols": [],
        "pivotCols": [],
        "pivotMode": False,
        "groupKeys": [],
        "filterModel": {},
        "sortModel": [],
    }
    return {**base, **extra}


def test_every_widget_follows_the_plugins_definition_and_response_schema(client):
    jsonschema = pytest.importorskip("jsonschema")
    known = handles()
    widgets = client.get("/widgets.json").json()
    assert len(widgets) == 36
    assert {w["type"] for w in widgets.values()} == set(known)
    for key, widget in widgets.items():
        handle = known[widget["type"]]
        definition = (widget.get("data") or {}).get(widget["type"])
        if definition is not None:
            jsonschema.validate(definition, handle["definition"])
        response = call(client, widget)
        assert response, key
        jsonschema.validate(response, handle["response"]["schema"])


def test_widgets_that_query_their_endpoint_post_with_no_param_of_their_own(client):
    widgets = client.get("/widgets.json").json()
    for key in ("aggrid_positions", "aggrid_ssrm", "aggrid_infinite_state"):
        assert widgets[key]["method"] == "POST"
        assert "params" not in widgets[key] or widgets[key]["params"] == []
    assert [p["paramName"] for p in widgets["aggrid_sql_pages"]["params"]] == ["sql"]
    assert widgets["aggrid_sql"]["params"][0]["paramName"] == "sql"


def test_the_cell_click_pair_shares_the_symbol(client):
    widgets = client.get("/widgets.json").json()
    clicks = widgets["ag_table_chart_cell_click"]["data"]["aggrid-table"]["columnsDefs"][0]["renderFnParams"]["groupBy"]["paramName"]
    assert clicks in params(widgets["ag_table_chart_company_detail"])
    assert client.get("/ag-table-chart/company", params={"symbol": "msft"}).json()[0]["company"] == "Microsoft"


def test_the_live_prices_move(client, monkeypatch):
    monkeypatch.setattr(server.time, "time", lambda: 0)
    before = client.get("/ag-table-chart/live").json()
    monkeypatch.setattr(server.time, "time", lambda: server.LIVE_SECONDS)
    after = client.get("/ag-table-chart/live").json()
    assert [r["symbol"] for r in before] == [r["symbol"] for r in after]
    assert [r["price"] for r in before] != [r["price"] for r in after]


def test_the_web_app_may_call_it(client):
    answer = client.get("/widgets.json", headers={"Origin": "http://localhost:3000"})
    assert answer.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_the_positions_table_answers_an_edit_with_the_book_recalculated(client, monkeypatch):
    monkeypatch.setattr(positions, "BOOK", positions.Book())
    first = client.post("/ag-grid/positions").json()
    before = {r["id"]: r for r in first["rowData"]}
    assert round(sum(r["weight"] for r in first["rowData"])) == 100
    assert [c["field"] for c in first["columnDefs"] if c.get("editable")] == ["quantity", "price"]
    assert first["gridOptions"]["enableCellExpressions"] is True
    assert all(r["target"].startswith("=") for r in first["rowData"])

    edit = {"event": {"type": "cellValueChanged", "rowId": "P01", "colId": "quantity", "oldValue": 1200, "newValue": 2400}}
    after = {r["id"]: r for r in client.post("/ag-grid/positions", json=edit).json()["rowData"]}
    assert after["P01"]["quantity"] == 2400
    assert after["P01"]["notional"] == round(2400 * before["P01"]["price"], 2)
    assert after["P02"]["weight"] < before["P02"]["weight"]
    assert client.post("/ag-grid/positions", json=edit).json()["rowData"][0]["quantity"] == 2400

    for refused in ({"type": "cellValueChanged", "rowId": "P01", "colId": "symbol", "newValue": "X"}, {"type": "cellValueChanged", "rowId": "P01", "colId": "price", "newValue": -1}, {"type": "cellClicked", "rowId": "P01"}):
        rows = client.post("/ag-grid/positions", json={"event": refused}).json()["rowData"]
        assert rows[0]["symbol"] == "AAPL" and rows[0]["price"] == before["P01"]["price"]


def test_ssrm_answers_columns_then_blocks_with_the_request_applied(client):
    first = client.post("/ag-grid/trades/ssrm").json()
    assert "rowData" not in first
    assert [c["field"] for c in first["columnDefs"]][:3] == ["id", "traded", "region"]

    page = client.post("/ag-grid/trades/ssrm", json=request(startRow=100, endRow=200, sortModel=[{"colId": "price", "sort": "asc"}])).json()
    assert page["rowCount"] == trades.TRADE_COUNT
    assert len(page["rowData"]) == 100
    prices = [r["price"] for r in page["rowData"]]
    assert prices == sorted(prices)

    filtered = client.post("/ag-grid/trades/ssrm", json=request(filterModel={"quantity": {"filterType": "number", "type": "greaterThan", "filter": 49000}})).json()
    assert filtered["rowCount"] < trades.TRADE_COUNT
    assert all(r["quantity"] > 49000 for r in filtered["rowData"])


def test_ssrm_groups_aggregates_and_pivots(client):
    desk = {"id": "desk", "field": "desk", "displayName": "Desk"}
    region = {"id": "region", "field": "region", "displayName": "Region"}
    notional = {"id": "notional", "field": "notional", "displayName": "Notional", "aggFunc": "sum"}

    groups = client.post("/ag-grid/trades/ssrm", json=request(rowGroupCols=[desk], valueCols=[notional])).json()
    assert {r["desk"] for r in groups["rowData"]} == set(trades.DESKS)
    assert groups["rowCount"] == len(trades.DESKS)
    assert round(sum(r["notional"] for r in groups["rowData"]), 0) == round(sum(t["notional"] for t in trades.TRADES), 0)

    children = client.post("/ag-grid/trades/ssrm", json=request(rowGroupCols=[desk], groupKeys=["FX"])).json()
    assert {r["desk"] for r in children["rowData"]} == {"FX"}
    assert "id" in children["rowData"][0]

    pivot = client.post("/ag-grid/trades/ssrm", json=request(rowGroupCols=[desk], valueCols=[notional], pivotCols=[region], pivotMode=True)).json()
    assert sorted(pivot["pivotResultFields"]) == sorted(f"{r}|notional" for r in trades.REGIONS)
    assert all("EMEA|notional" in r for r in pivot["rowData"])


def test_ssrm_applies_the_advanced_filter(client):
    advanced = {
        "filterType": "join",
        "type": "AND",
        "conditions": [
            {"filterType": "text", "colId": "desk", "type": "equals", "filter": "FX"},
            {
                "filterType": "join",
                "type": "OR",
                "conditions": [
                    {"filterType": "number", "colId": "quantity", "type": "greaterThan", "filter": 40000},
                    {"filterType": "dateString", "colId": "traded", "type": "lessThan", "filter": "2026-01-15"},
                ],
            },
        ],
    }
    answer = client.post("/ag-grid/trades/ssrm", json=request(filterModel=advanced, endRow=1000)).json()
    expected = [t for t in trades.TRADES if t["desk"] == "FX" and (t["quantity"] > 40000 or t["traded"][:10] < "2026-01-15")]
    assert answer["rowCount"] == len(expected) > 0
    assert all(r["desk"] == "FX" and (r["quantity"] > 40000 or r["traded"][:10] < "2026-01-15") for r in answer["rowData"])

    one = client.post("/ag-grid/trades/ssrm", json=request(filterModel={"filterType": "text", "colId": "region", "type": "startsWith", "filter": "em"})).json()
    assert one["rowCount"] == sum(1 for t in trades.TRADES if t["region"].lower().startswith("em"))

    unknown = client.post("/ag-grid/trades/ssrm", json=request(filterModel={"filterType": "text", "colId": "nope", "type": "equals", "filter": "x"})).json()
    assert "nope" in unknown["error"]
    deep = {"filterType": "text", "colId": "desk", "type": "equals", "filter": "FX"}
    for _ in range(trades.MAX_ADVANCED_DEPTH + 1):
        deep = {"filterType": "join", "type": "AND", "conditions": [deep]}
    assert "nested deeper" in client.post("/ag-grid/trades/ssrm", json=request(filterModel=deep)).json()["error"]


def test_ssrm_says_what_it_refuses(client):
    answer = client.post("/ag-grid/trades/ssrm", json=request(endRow=5000)).json()
    assert "1 to 1000 rows" in answer["error"]
    unknown = client.post("/ag-grid/trades/ssrm", json=request(rowGroupCols=[{"field": "nope"}])).json()
    assert "nope" in unknown["error"]


def test_sql_runs_one_read_and_refuses_the_rest(client):
    schema = client.post("/ag-grid/sql").json()["schema"]
    assert {t["name"] for t in schema["tables"]} == {"desks", "trades"}
    answer = client.post("/ag-grid/sql", json={"sql": "SELECT desk, count(*) AS n FROM trades GROUP BY desk ORDER BY desk"}).json()
    assert [c["name"] for c in answer["columns"]] == ["desk", "n"]
    assert [r[0] for r in answer["rows"]] == sorted(trades.DESKS)
    assert answer["truncated"] is False
    assert client.post("/ag-grid/sql", json={"sql": "SELECT * FROM trades"}).json()["truncated"] is True
    for refused in ("DELETE FROM trades", "ATTACH 'x.db' AS x", "SELECT 1; SELECT 2", "CREATE TABLE t (a)"):
        assert "error" in client.post("/ag-grid/sql", json={"sql": refused}).json(), refused
    assert client.post("/ag-grid/sql", json={"sql": "SELECT count(*) FROM trades"}).json()["rows"] == [[trades.TRADE_COUNT]]


def test_the_streams_send_snapshots_upserts_removals_and_transactions(client, monkeypatch):
    jsonschema = pytest.importorskip("jsonschema")
    schemas = {name: handles()[name]["response"]["schema"]["$defs"]["streamMessage"] for name in ("aggrid-streaming", "aggrid-ssrm")}
    monkeypatch.setattr(instruments, "TICK_SECONDS", 0)
    monkeypatch.setattr(instruments, "TRANSACTION_SECONDS", 0)
    monkeypatch.setattr(instruments, "TAPE_SECONDS", 0)
    with client.websocket_connect("/ag-grid/instruments/stream") as socket:
        snapshot = json.loads(socket.receive_text())
        assert snapshot["op"] == "snapshot" and len(snapshot["rows"]) == instruments.START_COUNT
        updates = [json.loads(socket.receive_text()) for _ in range(40)]
    for message in [snapshot, *updates]:
        jsonschema.validate(message, schemas["aggrid-streaming"])
    ops = {message["op"] for message in updates}
    assert {"upsert", "remove"} <= ops
    with client.websocket_connect("/ag-grid/tape/stream") as socket:
        message = json.loads(socket.receive_text())
    jsonschema.validate(message, schemas["aggrid-streaming"])
    assert all("id" not in row and "op" not in row for row in (message if isinstance(message, list) else [message]))
    with client.websocket_connect("/ag-grid/trades/updates") as socket:
        message = json.loads(socket.receive_text())
    jsonschema.validate(message, schemas["aggrid-ssrm"])
    assert message["op"] == "transaction" and message["route"] == [] and len(message["update"]) == 20


def test_a_step_lists_and_delists_instruments():
    import random

    rows = instruments.start()
    messages, next_id = instruments.step(rows, random.Random(1), instruments.LIST_EVERY * instruments.DELIST_EVERY, instruments.START_COUNT)
    assert [m["op"] for m in messages] == ["upsert", "upsert", "remove"]
    assert next_id == instruments.START_COUNT + 1
    assert len(rows) == instruments.START_COUNT


def test_the_infinite_backends_answer_blocks_in_their_own_shapes(client):
    block = {"startRow": 50, "endRow": 100, "sortModel": [{"colId": "price", "sort": "desc"}], "filterModel": {}}
    answer = client.post("/ag-grid/trades/infinite/state", json=block).json()
    assert answer["rowCount"] == trades.TRADE_COUNT and len(answer["rowData"]) == 50
    prices = [r["price"] for r in answer["rowData"]]
    assert prices == sorted(prices, reverse=True)

    rest = client.get("/ag-grid/trades/infinite/rest", params={"offset": 0, "limit": 25, "sort": "quantity", "order": "asc"}).json()
    assert rest["total"] == trades.TRADE_COUNT and len(rest["items"]) == 25
    assert [r["quantity"] for r in rest["items"]] == sorted(r["quantity"] for r in rest["items"])
    day = trades.TRADES[3]["traded"][:10]
    on_day = {"traded": {"filterType": "date", "type": "equals", "dateFrom": f"{day} 00:00:00", "dateTo": None}}
    filtered = client.get("/ag-grid/trades/infinite/rest", params={"offset": 0, "limit": 50, "filterModel": json.dumps(on_day)}).json()
    assert filtered["total"] == sum(1 for t in trades.TRADES if t["traded"][:10] == day) > 0
    assert {r["traded"][:10] for r in filtered["items"]} == {day}
    assert "not JSON" in client.get("/ag-grid/trades/infinite/rest", params={"filterModel": "{"}).json()["error"]

    listed = client.get("/ag-grid/trades/infinite/list", params={"skip": trades.TRADE_COUNT - 10, "top": 50}).json()
    assert isinstance(listed, list) and len(listed) == 10

    assert "whole number" in client.get("/ag-grid/trades/infinite/rest", params={"offset": "x"}).json()["error"]


def test_server_side_sql_pages_sorts_and_filters_a_query(client):
    query = "SELECT id, desk, quantity FROM trades"
    first = client.post("/ag-grid/sql-pages", json={"sql": query}).json()
    assert len(first["rowData"]) == 100 and first["rowCount"] > 100
    block = {"startRow": 0, "endRow": 5, "sortModel": [{"colId": "quantity", "sort": "desc"}], "filterModel": {"desk": {"filterType": "text", "type": "equals", "filter": "FX"}}}
    page = client.post("/ag-grid/sql-pages", json={"sql": query, **block}).json()
    assert len(page["rowData"]) == 5
    assert {r["desk"] for r in page["rowData"]} == {"FX"}
    quantities = [r["quantity"] for r in page["rowData"]]
    assert quantities == sorted(quantities, reverse=True)
    bad = client.post("/ag-grid/sql-pages", json={"sql": query, "sortModel": [{"colId": "x; drop", "sort": "asc"}]}).json()
    assert "no column" in bad["error"]
    refused = client.post("/ag-grid/sql-pages", json={"sql": "DELETE FROM trades"}).json()
    assert "error" in refused


def test_the_file_widget_examples_carry_a_workbook_and_a_csv(client):
    import base64
    import io
    import zipfile

    workbook = client.get("/ag-grid/files/positions").json()["file"]
    assert workbook["name"] == "positions.xlsx"
    parts = zipfile.ZipFile(io.BytesIO(base64.b64decode(workbook["base64"]))).namelist()
    assert {"xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/styles.xml"} <= set(parts)
    csv = client.get("/ag-grid/files/trades-csv").json()["csv"]
    assert csv.startswith("id,desk,product,quantity,price\n") and len(csv.splitlines()) == 101


def test_the_file_examples_are_served_as_files(client):
    workbook = client.get("/ag-grid/files/positions.xlsx")
    assert workbook.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    assert 'filename="positions.xlsx"' in workbook.headers["content-disposition"]
    assert workbook.content[:2] == b"PK"
    csv = client.get("/ag-grid/files/trades.csv")
    assert csv.headers["content-type"].startswith("text/csv") and csv.text.startswith("id,desk,")


def test_a_price_that_is_not_finite_is_refused_and_the_book_keeps_answering(client, monkeypatch):
    monkeypatch.setattr(positions, "BOOK", positions.Book())
    for value in ("NaN", "inf", "-inf"):
        for column in ("price", "quantity"):
            event = {"type": "cellValueChanged", "rowId": "P01", "colId": column, "newValue": value}
            assert client.post("/ag-grid/positions", json={"event": event}).status_code == 200
    row = client.post("/ag-grid/positions", json={}).json()["rowData"][0]
    assert (row["price"], row["quantity"]) == (227.5, 1200)


SQL_CODES = "SELECT 'FX_1' AS code UNION ALL SELECT 'FX1' UNION ALL SELECT '50%' UNION ALL SELECT '501'"


def codes(client, filter_type: str, value: str) -> list:
    body = {"sql": SQL_CODES, "startRow": 0, "endRow": 10, "filterModel": {"code": {"filterType": "text", "type": filter_type, "filter": value}}}
    return sorted(r["code"] for r in client.post("/ag-grid/sql-pages", json=body).json()["rowData"])


def test_paged_sql_text_filters_match_percent_and_underscore_literally(client):
    assert codes(client, "equals", "FX_1") == ["FX_1"]
    assert codes(client, "notEqual", "FX_1") == ["50%", "501", "FX1"]
    assert codes(client, "contains", "50%") == ["50%"]
    assert codes(client, "startsWith", "FX_") == ["FX_1"]
    assert codes(client, "equals", "fx_1") == ["FX_1"]
    assert codes(client, "notEqual", "fx_1") == ["50%", "501", "FX1"]


def test_paged_sql_takes_a_query_that_ends_in_a_comment(client):
    answer = client.post("/ag-grid/sql-pages", json={"sql": "SELECT desk FROM trades -- all desks", "startRow": 0, "endRow": 5}).json()
    assert "error" not in answer and len(answer["rowData"]) == 5


def test_bad_paging_input_is_an_answer_in_words_not_a_server_error(client):
    sql = "SELECT desk FROM trades"
    for body in (
        {"sql": sql, "startRow": "x", "endRow": 10},
        {"sql": sql, "startRow": 0, "endRow": 10, "sortModel": ["desk"]},
        {"sql": sql, "startRow": 0, "endRow": 10, "filterModel": ["desk"]},
        {"sql": sql, "startRow": 1e30, "endRow": 10},
        {"sql": sql, "startRow": 2**63, "endRow": 2**63 + 10},
        {"sql": "SELECT price FROM trades", "startRow": 0, "endRow": 10, "filterModel": {"price": {"filterType": "number", "type": "equals", "filter": 10**30}}},
    ):
        answer = client.post("/ag-grid/sql-pages", json=body)
        assert answer.status_code == 200 and "error" in answer.json(), body
    assert len(client.post("/ag-grid/sql-pages", json={"sql": sql, "startRow": "0", "endRow": "5"}).json()["rowData"]) == 5
    text_number = client.get("/ag-grid/trades/infinite/rest", params={"filterModel": json.dumps({"price": {"filterType": "number", "type": "greaterThan", "filter": "100"}})})
    assert text_number.status_code == 200 and all(r["price"] > 100 for r in text_number.json()["items"])
    on_text = client.post("/ag-grid/trades/ssrm", json={"startRow": 0, "endRow": 10, "event": {"type": "getRows"}, "filterModel": {"filterType": "number", "colId": "desk", "type": "lessThan", "filter": 5}})
    assert on_text.status_code == 200 and "not a number column" in on_text.json()["error"]
    not_number = client.get("/ag-grid/trades/infinite/rest", params={"filterModel": json.dumps({"price": {"filterType": "number", "type": "equals", "filter": "ten"}})})
    assert not_number.status_code == 200 and "needs a number" in not_number.json()["error"]
    for wrong in ({"filterModel": ["desk"]}, {"sortModel": 5}, {"sortModel": {"colId": "desk"}}, {"groupKeys": 5}, {"groupKeys": {"a": 1}}):
        answer = client.post("/ag-grid/trades/ssrm", json={"startRow": 0, "endRow": 10, "event": {"type": "getRows"}, **wrong})
        assert answer.status_code == 200 and "error" in answer.json(), wrong
    for wrong in ({"filterModel": ["desk"]}, {"sortModel": 5}):
        answer = client.post("/ag-grid/trades/infinite/state", json={"startRow": 0, "endRow": 10, **wrong})
        assert answer.status_code == 200 and "error" in answer.json(), wrong
    odd_sort = client.post("/ag-grid/trades/ssrm", json={"startRow": 0, "endRow": 10, "event": {"type": "getRows"}, "sortModel": [{"colId": ["desk"], "sort": "asc"}]})
    assert odd_sort.status_code == 200 and len(odd_sort.json()["rowData"]) == 10
    unfiltered = client.post("/ag-grid/trades/ssrm", json={"startRow": 0, "endRow": 10, "event": {"type": "getRows"}, "filterModel": []})
    assert unfiltered.status_code == 200 and unfiltered.json()["rowCount"] == len(trades.TRADES)


def rings_of(geometry: dict) -> list:
    if geometry["type"] == "Polygon":
        return geometry["coordinates"]
    return [ring for polygon in geometry["coordinates"] for ring in polygon]


def test_the_chart_type_examples_draw_real_data_on_a_real_map(client):
    widgets = {key: w for key, w in client.get("/widgets.json").json().items() if w["category"] == chart_types.CATEGORY}
    views = {key: w["data"]["aggrid-table"]["chartView"] for key, w in widgets.items()}
    assert sorted(v["chartType"] for v in views.values()) == sorted(["candlestick", "ohlc", "sankey", "chord", "radialGauge", "linearGauge", "mapShape", "mapLine", "mapMarker"])
    rows = {key: client.get(w["endpoint"]).json() for key, w in widgets.items()}
    for key, view in views.items():
        assert rows[key], key
        assert all(set(view["cellRangeCols"][view["chartType"]]) <= set(row) for row in rows[key]), key

    for key in ("aggrid_chart_candlestick", "aggrid_chart_ohlc"):
        assert all(r["low"] <= min(r["open"], r["close"]) <= max(r["open"], r["close"]) <= r["high"] for r in rows[key]), key
    assert len(rows["aggrid_chart_candlestick"]) == 90
    assert all(date.fromisoformat(r["date"]).weekday() == 0 for r in rows["aggrid_chart_ohlc"])

    book = sum(t["notional"] for t in trades.TRADES)
    for key in ("aggrid_chart_sankey", "aggrid_chart_chord"):
        assert abs(sum(r["notional"] for r in rows[key]) - book) < 1, key
    limits = rows["aggrid_chart_radial_gauge"]
    assert limits[0]["desk"] == "Rates" and all(0 < r["used"] < r["limit"] for r in limits)
    assert all(0 < r["var"] <= r["limit"] for r in rows["aggrid_chart_linear_gauge"])

    world = geo.countries()
    names = {f["properties"]["iso3"] for f in world["features"]}
    assert len(world["features"]) > 170 and {"USA", "GBR", "DEU", "JPN", "AUS", "BRA", "ZAF"} <= names
    for feature in world["features"]:
        for ring in rings_of(feature["geometry"]):
            assert len(ring) >= 4 and ring[0] == ring[-1], feature["properties"]["iso3"]
            crossings = sum(1 for a, b in zip(ring, ring[1:]) if abs(a[0] - b[0]) > 180)
            assert crossings == 0 or (feature["properties"]["iso3"] == "ATA" and crossings == 1), feature["properties"]["iso3"]
            assert all(-180 <= lon <= 180 for lon, _ in ring), feature["properties"]["iso3"]
    fiji = next(f for f in world["features"] if f["properties"]["iso3"] == "FJI")
    assert {lon > 0 for ring in rings_of(fiji["geometry"]) for lon, _ in ring} == {True, False}, "Fiji keeps its islands on both sides of 180°"
    for feature in world["features"]:
        for ring in rings_of(feature["geometry"]):
            area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:])) / 2
            assert abs(area) > 0, f"{feature['properties']['iso3']} has a ring with no area"
    russia = next(f for f in world["features"] if f["properties"]["iso3"] == "RUS")
    on_meridian = [lat for ring in rings_of(russia["geometry"]) for lon, lat in ring if abs(lon) == 180]
    assert on_meridian and 64 < min(on_meridian) and max(on_meridian) < 72, "only Chukotka meets the 180° meridian"
    rus_lons = [lon for ring in rings_of(russia["geometry"]) for lon, _ in ring if lon < 0]
    assert min(rus_lons) >= -180 and max(rus_lons) < -168, "the part of Russia west of 180° is Chukotka alone"
    assert {r["iso3"] for r in rows["aggrid_chart_map_shape"]} <= names
    assert views["aggrid_chart_map_shape"]["topology"] == world
    lines = {f["properties"]["name"] for f in views["aggrid_chart_map_line"]["topology"]["features"] if "name" in f["properties"]}
    assert {r["route"] for r in rows["aggrid_chart_map_line"]} == lines
    assert all(-90 <= r["latitude"] <= 90 and -180 <= r["longitude"] <= 180 for r in rows["aggrid_chart_map_marker"])


def test_the_sql_data_source_answers_the_plugin_backend_with_a_schema_rows_or_an_error(client):
    schema = client.post("/sql", json={"sql": ""}).json()["schema"]
    assert {t["name"] for t in schema["tables"]} == {"trades", "desks"}
    answer = client.post("/sql", json={"sql": "SELECT COUNT(*) FROM trades"}).json()
    assert answer["rows"] == [[len(trades.TRADES)]]
    long_query = "SELECT COUNT(*) FROM trades WHERE " + " OR ".join(f"id = 'T{i:06d}'" for i in range(400))
    assert len(long_query) > 4096 and client.post("/sql", json={"sql": long_query}).json()["rows"] == [[400]]
    assert "not authorized" in client.post("/sql", json={"sql": "DROP TABLE trades"}).json()["error"]
