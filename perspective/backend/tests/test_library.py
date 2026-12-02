import duckdb_server
import perspective
import pytest
from conftest import COLUMNS, ROWS, table_name


@pytest.fixture(scope="module")
def native():
    data = {name: [row[i] for row in ROWS] for i, name in enumerate(COLUMNS)}
    data["traded_at"] = [moment.isoformat(sep=" ") for moment in data["traded_at"]]
    return perspective.Server().new_local_client().table(data, name="trades")


def virtual(connection):
    return connection.client.open_table(table_name(connection))


def same(left, right):
    if isinstance(left, float) or isinstance(right, float):
        return left == pytest.approx(right, rel=1e-9, abs=1e-9)
    if isinstance(left, list) and isinstance(right, list):
        return len(left) == len(right) and all(same(a, b) for a, b in zip(left, right, strict=True))
    return left == right


def compare(connection, native, start=0, end=None, **config):
    view, reference = virtual(connection).view(**config), native.view(**config)
    try:
        assert view.num_rows() == reference.num_rows()
        stop = reference.num_rows() if end is None else end
        got, want = view.to_columns(start_row=start, end_row=stop), reference.to_columns(start_row=start, end_row=stop)
        assert set(got) == set(want)
        for name in want:
            assert same(got[name], want[name]), f"{name}: {got[name][:6]} != {want[name][:6]}"
    finally:
        view.delete()
        reference.delete()


def test_the_library_lists_the_table_its_schema_and_its_size(connection):
    assert any(name.endswith("trades") for name in connection.client.get_hosted_table_names())
    table = virtual(connection)
    assert table.schema() == {
        "id": "integer",
        "symbol": "string",
        "desk": "string",
        "side": "string",
        "quantity": "integer",
        "price": "float",
        "traded_at": "datetime",
    }
    assert table.size() == len(ROWS)


CONFIGS = {
    "flat, sorted and paged": ({"columns": ["id", "symbol", "price"], "sort": [["price", "desc"], ["id", "asc"]]}, 10, 20),
    "filtered": ({"columns": ["id"], "filter": [["symbol", "==", "AAPL"], ["quantity", ">", 3000]], "sort": [["id", "asc"]]}, 0, None),
    "one group": ({"group_by": ["symbol"], "columns": ["quantity", "price"], "aggregates": {"quantity": "sum", "price": "avg"}}, 0, None),
    "two groups": ({"group_by": ["symbol", "side"], "columns": ["quantity"], "aggregates": {"quantity": "sum"}}, 0, None),
    "one group, sorted by the aggregate": ({"group_by": ["symbol"], "columns": ["quantity"], "aggregates": {"quantity": "sum"}, "sort": [["quantity", "desc"]]}, 0, None),
    "flat rollup": ({"group_by": ["symbol"], "columns": ["quantity"], "aggregates": {"quantity": "sum"}, "group_rollup_mode": "flat"}, 0, None),
    "total rollup": ({"group_by": ["symbol"], "columns": ["quantity"], "aggregates": {"quantity": "sum"}, "group_rollup_mode": "total"}, 0, None),
    "an expression": ({"columns": ["id", "price", "fee"], "expressions": {"fee": '"price" * 0.0001'}, "sort": [["id", "asc"]]}, 0, 40),
    "an expression in groups": ({"group_by": ["symbol"], "columns": ["fee"], "expressions": {"fee": '"price" * 0.0001'}, "aggregates": {"fee": "sum"}}, 0, None),
    "a rolling window": (
        {"columns": ["id", "price", "avg3"], "windows": {"avg3": {"column": "price", "aggregate": "avg", "rows": 2, "order_by": ["id", "asc"]}}, "sort": [["id", "asc"]]},
        0,
        60,
    ),
    "a running window": (
        {"columns": ["id", "running"], "windows": {"running": {"column": "price", "aggregate": "sum", "cumulative": True, "order_by": ["id", "asc"]}}, "sort": [["id", "asc"]]},
        0,
        60,
    ),
}

LIBRARY_BUGS = {
    "total rollup": "perspective-python 5.10.0 generates SQL for group_rollup_mode total that no database accepts: ORDER BY GROUPING_ID(...) without a GROUP BY (DuckDB) and an undefined __ROW_PATH_0__ alias (ClickHouse)",
}


@pytest.mark.parametrize("label", [pytest.param(label, marks=pytest.mark.xfail(reason=LIBRARY_BUGS[label], strict=True)) if label in LIBRARY_BUGS else label for label in CONFIGS])
def test_the_virtual_server_gives_what_perspectives_own_engine_gives(connection, native, label):
    config, start, end = CONFIGS[label]
    compare(connection, native, start, end, **config)


def test_groups_sorted_by_the_aggregate_at_two_levels_match_the_engine(connection, native):
    config = {"group_by": ["symbol", "side"], "columns": ["quantity"], "aggregates": {"quantity": "sum"}, "sort": [["quantity", "desc"]]}
    compare(connection, native, **config)


def test_split_by_matches_the_engine_where_the_database_can_pivot(connection, native):
    if connection.engine != "duckdb":
        pytest.skip("only DuckDB can pivot: ClickHouse and PostgreSQL have no PIVOT statement")
    compare(connection, native, group_by=["symbol"], split_by=["side"], columns=["quantity"], aggregates={"quantity": "sum"})


def test_views_and_sessions_are_removed_when_the_card_closes(connection, world):
    _app, sessions, _calls = world
    table = virtual(connection)
    views = [table.view(group_by=["symbol"], columns=["quantity"]), table.view(columns=["id"])]
    for view in views:
        view.to_columns()
    for view in views:
        view.delete()
    if connection.engine == "duckdb":
        session = duckdb_server.sessions[connection.session_id]
        assert session.connection.execute("SELECT count(*) FROM duckdb_tables() WHERE temporary").fetchone()[0] == 0
    assert connection.close().json() == {"closed": True}
    assert not sessions.items
    assert connection.session_id not in duckdb_server.sessions
