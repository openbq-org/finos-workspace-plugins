import copy
import json
from pathlib import Path

import pytest
import schemas
from jsonschema import Draft7Validator

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = schemas.manifest()
META = json.loads((ROOT / "src" / "plugins.meta.json").read_text(encoding="utf-8"))
DEFINITIONS = {handle["type"]: handle["definition"] for widget in MANIFEST["contributes"]["widgets"] for handle in widget["handles"]}
BY_NAME = {plugin["name"]: plugin for plugin in META}
ALL_MODES = {"rollup", "flat", "total"}


def rewrite(node):
    if isinstance(node, dict):
        return {key: (value.replace("#/$defs/", "#/definitions/") if key == "$ref" else rewrite(value)) for key, value in node.items()}
    if isinstance(node, list):
        return [rewrite(item) for item in node]
    return node


def validator(type_id: str) -> Draft7Validator:
    fragment = copy.deepcopy(DEFINITIONS[type_id])
    definitions = fragment.pop("$defs")
    schema = rewrite({**fragment, "definitions": definitions})
    Draft7Validator.check_schema(schema)
    return Draft7Validator(schema)


TABLE = validator("perspective")


def valid(definition: dict, checker: Draft7Validator = TABLE) -> bool:
    return checker.is_valid(definition)


def slotted(plugin: dict) -> bool:
    return len(plugin["slots"]) > 1


def columns_of(plugin: dict, count: int):
    if not slotted(plugin):
        return [f"c{i}" for i in range(count)]
    return {slot: f"c{i}" for i, slot in enumerate(plugin["slots"][:count])}


def sample(plugin: dict) -> dict:
    columns = columns_of(plugin, max(plugin["min_columns"], 1))
    config = {option["key"]: option["default"] for option in plugin["options"] if "default" in option}
    return {
        "plugin": plugin["name"],
        "columns": columns,
        "group_by": ["g"],
        "split_by": ["s"],
        "group_rollup_mode": plugin["group_rollup_modes"][0],
        "split_rollup_mode": plugin["split_rollup_modes"][0],
        "plugin_config": config,
    }


@pytest.mark.parametrize("type_id", list(DEFINITIONS))
def test_every_definition_is_a_valid_draft_7_schema_once_the_host_has_moved_its_defs(type_id):
    validator(type_id)


@pytest.mark.parametrize("name", list(BY_NAME))
def test_a_view_with_what_the_plugin_declares_is_accepted(name):
    assert valid(sample(BY_NAME[name]))


@pytest.mark.parametrize("name", list(BY_NAME))
def test_a_bound_of_an_option_is_inclusive_and_one_beyond_it_is_refused(name):
    plugin = BY_NAME[name]
    for option in plugin["options"]:
        for bound, step in (("minimum", -1), ("maximum", 1)):
            if option.get("type") in ("integer", "number") and bound in option:
                base = sample(plugin)
                base["plugin_config"] = {option["key"]: option[bound]}
                assert valid(base), f"{name}.{option['key']} at its {bound}"
                base["plugin_config"] = {option["key"]: option[bound] + step}
                assert not valid(base), f"{name}.{option['key']} past its {bound}"


@pytest.mark.parametrize("name", list(BY_NAME))
def test_a_value_of_the_wrong_kind_or_an_unknown_option_is_refused(name):
    plugin = BY_NAME[name]
    for option in plugin["options"]:
        wrong = {"boolean": "yes", "enum": "nonsense", "integer": "many", "number": "many", "string": 5}[option["type"]]
        base = sample(plugin)
        base["plugin_config"] = {option["key"]: wrong}
        assert not valid(base), f"{name}.{option['key']}"
    base = sample(plugin)
    base["plugin_config"] = {"nothing_here": 1}
    assert not valid(base)
    base["plugin_config"] = {"nested": {"font_size": 12}}
    assert not valid(base)


@pytest.mark.parametrize("name", list(BY_NAME))
def test_the_option_of_another_plugin_is_refused(name):
    plugin = BY_NAME[name]
    own = {option["key"] for option in plugin["options"]}
    for other in META:
        for option in other["options"]:
            if option["key"] not in own:
                base = sample(plugin)
                base["plugin_config"] = {option["key"]: option.get("default", True)}
                assert not valid(base), f"{name} took {other['name']}'s {option['key']}"
                return
    pytest.skip("every option of every plugin is this plugin's")


@pytest.mark.parametrize("name", list(BY_NAME))
def test_only_the_rollup_modes_the_plugin_declares_are_accepted(name):
    plugin = BY_NAME[name]
    for mode in ALL_MODES:
        base = sample(plugin)
        base["group_rollup_mode"] = mode
        assert valid(base) == (mode in plugin["group_rollup_modes"]), f"{name} group {mode}"
    for mode in ("flat", "rollup"):
        base = sample(plugin)
        base["split_rollup_mode"] = mode
        assert valid(base) == (mode in plugin["split_rollup_modes"]), f"{name} split {mode}"
    base = sample(plugin)
    base["group_rollup_mode"] = "nonsense"
    assert not valid(base)


@pytest.mark.parametrize("name", [name for name, plugin in BY_NAME.items() if plugin["min_columns"] > 0])
def test_a_plugin_needs_the_columns_it_declares(name):
    plugin = BY_NAME[name]
    base = sample(plugin)
    base["columns"] = columns_of(plugin, plugin["min_columns"] - 1)
    assert not valid(base)
    base["columns"] = columns_of(plugin, plugin["min_columns"])
    assert valid(base)
    if slotted(plugin):
        base["columns"] = {**columns_of(plugin, plugin["min_columns"]), plugin["slots"][-1]: [f"c{i}" for i in range(201)]}
    else:
        base["columns"] = [f"c{i}" for i in range(201)]
    assert not valid(base)


@pytest.mark.parametrize("name", list(BY_NAME))
def test_a_chart_with_several_slots_takes_its_columns_by_slot_name_and_never_a_null(name):
    plugin = BY_NAME[name]
    base = sample(plugin)
    if not slotted(plugin):
        assert not valid({**base, "columns": [*base["columns"], None]}), name
        assert not valid({**base, "columns": {plugin["slots"][0]: "a"}}), name
        return
    *single, last = plugin["slots"]
    assert valid({**base, "columns": {**base["columns"], last: ["a", "b"]}}), name
    assert valid({**base, "columns": {slot: "a" for slot in single}}), name
    assert not valid({**base, "columns": list(base["columns"].values())}), name
    assert not valid({**base, "columns": {**base["columns"], "Width": "a"}}), name
    assert not valid({**base, "columns": {**base["columns"], single[0]: None}}), name
    assert not valid({**base, "columns": {**base["columns"], single[0]: ["a"]}}), name
    assert not valid({**base, "columns": {**base["columns"], last: "a"}}), name


def test_a_view_without_a_plugin_is_a_datagrid_and_takes_the_grid_and_nothing_else():
    assert valid({"columns": ["a"], "group_rollup_mode": "total", "plugin_config": {"edit_mode": "EDIT", "row_height": 30}})
    assert valid({"group_by": ["a"], "title": "Trades", "sort": [["a", "asc"]]})
    assert not valid({"plugin_config": {"legend_mode": "auto"}})
    assert not valid({"columns": ["a"], "plugin": "Nonsense"})
    assert not valid({"plugin": "Treemap", "plugin_config": {"edit_mode": "EDIT"}})
    assert not valid({"unknown": 1})


def test_the_keys_that_are_the_same_for_every_plugin_are_checked_in_every_option():
    for name in BY_NAME:
        base = sample(BY_NAME[name])
        assert valid({**base, "title": "a", "settings": True, "filter_op": "or", "group_by_depth": 2}), name
        assert not valid({**base, "filter_op": "xor"}), name
        assert not valid({**base, "group_by_depth": 99}), name
        assert not valid({**base, "title": "x" * 81}), name


def test_each_type_takes_its_own_keys_and_nothing_else():
    assert valid({"table": "t", "index": "id", "tables": {"a": {"index": "id"}}})
    assert not valid({"engine": "duckdb"})
    streaming = validator("perspective-streaming")
    assert valid({"index": "symbol", "plugin": "Datagrid", "sort": [["symbol", "asc"]]}, streaming)
    virtual = validator("perspective-virtual")
    assert valid({"engine": "duckdb", "table": "data.ticks", "pageSize": 500, "features": {"group_rollup_mode": ["rollup", "flat"]}, "plugin": "Y Bar", "group_by": ["a"], "columns": ["b"], "group_rollup_mode": "flat"}, virtual)
    assert not valid({"table": "data.ticks"}, virtual)
    assert not valid({"engine": "duckdb"}, virtual)
    assert not valid({"engine": "mysql", "table": "t"}, virtual)
    assert not valid({"engine": "duckdb", "table": "t", "index": "id"}, virtual)
    assert not valid({"engine": "duckdb", "table": "t", "pageSize": 5}, virtual)
    assert not valid({"engine": "duckdb", "table": "t", "plugin": "Y Bar", "group_rollup_mode": "total"}, virtual)
    websocket = validator("perspective-websocket")
    assert valid({"table": "trades", "plugin": "Treemap", "group_by": ["a"], "columns": {"Size": "b"}, "plugin_config": {"legend_mode": "none"}}, websocket)
    assert valid({}, websocket)
    assert not valid({"engine": "duckdb"}, websocket)
    assert not valid({"table": "trades", "tables": {}}, websocket)



def test_an_aggregate_is_a_name_or_a_pair_never_a_list_of_one():
    check = validator("perspective")
    assert check.is_valid({"group_by": ["desk"], "columns": ["notional"], "aggregates": {"notional": "sum"}})
    assert check.is_valid({"group_by": ["desk"], "columns": ["price"], "aggregates": {"price": ["weighted mean", ["quantity"]]}})
    assert not check.is_valid({"group_by": ["desk"], "columns": ["notional"], "aggregates": {"notional": ["sum"]}})
    artifact = next(widget["artifact"] for widget in MANIFEST["contributes"]["widgets"] if widget.get("artifact"))
    data = Draft7Validator(artifact["data"])
    rows = [{"desk": "Delta One", "notional": 1.0}]
    assert data.is_valid({"rows": rows, "view": {"plugin": "Treemap", "group_by": ["desk"], "columns": {"Size": "notional"}, "aggregates": {"notional": "sum"}}})
    assert not data.is_valid({"rows": rows, "view": {"plugin": "Treemap", "group_by": ["desk"], "columns": {"Size": "notional"}, "aggregates": {"notional": ["sum"]}}})
