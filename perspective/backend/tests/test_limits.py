import json

import duckdb
import perspective
import pytest
from conftest import Connection
from limits import MAX_PAGE, MIN_PAGE, Limited, narrow, parse_features, parse_page_size
from perspective.virtual_servers.duckdb import DuckDBVirtualServerHandler

OFFERED = {
    "group_by": True,
    "split_by": True,
    "sort": True,
    "expressions": True,
    "expand_collapse": True,
    "group_rollup_mode": ["rollup", "flat", "total"],
    "split_rollup_mode": ["flat", "rollup"],
    "filter_ops": {"integer": ["==", "!=", ">"], "string": ["==", "LIKE"]},
    "aggregates": {"integer": ["sum", "avg", "count"], "string": ["count", "any"]},
    "window_aggregates": {"integer": [{"name": "cumulative_sum", "offset": False}, {"name": "lag", "offset": True}]},
}


def test_a_flag_can_be_turned_off_and_never_on():
    assert narrow(OFFERED, {"expressions": False})["expressions"] is False
    assert narrow(OFFERED, {"sort": True})["sort"] is True
    assert narrow({"sort": False}, {"sort": True})["sort"] is False
    assert "update" not in narrow(OFFERED, {"update": True})


def test_modes_and_names_are_cut_down_to_the_intersection_and_what_is_absent_is_kept():
    narrowed = narrow(OFFERED, {"group_rollup_mode": ["rollup", "flat", "nonsense"], "aggregates": {"integer": ["sum", "nothing"]}, "window_aggregates": {"integer": ["lag"]}})
    assert narrowed["group_rollup_mode"] == ["rollup", "flat"]
    assert narrowed["aggregates"] == {"integer": ["sum"], "string": ["count", "any"]}
    assert narrowed["window_aggregates"] == {"integer": [{"name": "lag", "offset": True}]}
    assert narrowed["split_rollup_mode"] == OFFERED["split_rollup_mode"]
    assert narrowed["filter_ops"] == OFFERED["filter_ops"]
    assert narrow(OFFERED, {}) == OFFERED
    assert OFFERED["group_rollup_mode"] == ["rollup", "flat", "total"]


@pytest.mark.parametrize(
    "text",
    ["nope", "[]", '{"nothing": true}', '{"sort": "yes"}', '{"group_rollup_mode": "rollup"}', '{"aggregates": {"integer": "sum"}}', '{"filter_ops": []}'],
)
def test_features_that_are_not_the_librarys_are_refused(text):
    with pytest.raises(ValueError):
        parse_features(text)


def test_features_and_page_sizes_that_are_right_are_parsed():
    assert parse_features(None) == parse_features("") == {}
    assert parse_features(json.dumps({"expressions": False, "group_rollup_mode": ["flat"], "aggregates": {"integer": ["sum"]}})) == {"expressions": False, "group_rollup_mode": ["flat"], "aggregates": {"integer": ["sum"]}}
    assert parse_page_size(None) is None
    assert parse_page_size(MIN_PAGE) == MIN_PAGE and parse_page_size(500.0) == 500 and parse_page_size(MAX_PAGE) == MAX_PAGE
    for bad in (MIN_PAGE - 1, MAX_PAGE + 1, 12.5, "500", True, [1]):
        with pytest.raises(ValueError):
            parse_page_size(bad)


@pytest.fixture
def limited_client():
    database = duckdb.connect()
    database.execute("CREATE TABLE t AS SELECT i AS id, 'S' || (i % 3) AS symbol FROM range(100) r(i)")

    def build(features=None, page_size=None):
        server = perspective.VirtualServer(Limited(DuckDBVirtualServerHandler(database), features, page_size))
        client = perspective.Client(lambda message: client.handle_response(server.handle_request(message)))
        return client, client.open_table(client.get_hosted_table_names()[0])

    yield build
    database.close()


def test_a_window_is_cut_to_the_page_size_wherever_it_starts_and_a_smaller_one_is_left_alone(limited_client):
    _client, table = limited_client(page_size=10)
    view = table.view(columns=["id"])
    assert view.num_rows() == 100
    assert view.to_columns(start_row=0, end_row=30)["id"] == [float(i) for i in range(10)]
    assert view.to_columns(start_row=20, end_row=80)["id"] == [float(i) for i in range(20, 30)]
    assert view.to_columns(start_row=20, end_row=25)["id"] == [float(i) for i in range(20, 25)]
    assert len(view.to_columns()["id"]) == 10
    view.delete()


def test_without_a_page_size_the_whole_window_comes_back(limited_client):
    _client, table = limited_client()
    view = table.view(columns=["id"])
    assert len(view.to_columns(start_row=0, end_row=60)["id"]) == 60
    view.delete()


def test_the_handler_offers_the_narrowed_features_to_the_server(limited_client):
    handler = Limited(DuckDBVirtualServerHandler(duckdb.connect()), {"expressions": False, "group_rollup_mode": ["rollup", "flat"]})
    features = handler.get_features()
    assert features["expressions"] is False
    assert features["group_rollup_mode"] == ["rollup", "flat"]
    assert features["group_by"] is True
    assert handler.get_hosted_tables is not None


def test_a_route_call_carries_the_features_and_the_page_size_into_the_session(world):
    app, sessions, _calls = world
    connection = Connection(app, "duckdb", "session-limits-1234", extra={"features": json.dumps({"expressions": False}), "page_size": 25})
    connection.client.get_hosted_table_names()
    session = sessions.items[("caller-1", "session-limits-1234")]
    assert session.limits.features == {"expressions": False}
    assert session.limits.page_size == 25


@pytest.mark.parametrize("extra", [{"features": "nope"}, {"features": json.dumps({"nothing": 1})}, {"page_size": 5}, {"page_size": "many"}])
def test_a_route_call_with_features_or_a_page_size_that_are_wrong_is_refused(world, extra):
    app, _sessions, calls = world
    answer = app.post(
        "/.workspace/routes/request",
        json={"args": {"engine": "duckdb", "session": "session-limits-1234", "messages": json.dumps(["AAAA"]), **extra}},
        headers={"X-Workspace-Call": "t"},
    )
    assert answer.status_code == 400
    assert not calls
