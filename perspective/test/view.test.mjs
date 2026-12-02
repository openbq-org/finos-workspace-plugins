import assert from "node:assert/strict";
import { test } from "node:test";
import { columnProblems, completeToken, definitionToken, dropNulls, engineColumns, fromEngine, plainColumns, plainFilter, shownTable, slotsOf, toEngine, unknownViewKeys, normalizePlugin, fit, jsonSize, MAX_VIEW_CHARS, parseView, prune, pruneLayout, sanitize, toWorkspace } from "../src/view.js";

test("a view without a table keeps the table that the card shows, then the definition's, then the first", () => {
  const tables = ["trades", "securities", "trades_by_security"];
  const showing = { panels: { main: { table: "trades_by_security", plugin: "Datagrid" } } };
  assert.equal(shownTable(showing, { table: "trades" }, tables), "trades_by_security");
  assert.equal(shownTable({ panels: { other: { table: "securities" } } }, {}, tables), "securities");
  assert.equal(shownTable({ panels: {} }, { table: "trades_by_security" }, tables), "trades_by_security");
  assert.equal(shownTable(null, { table: "trades_by_security" }, tables), "trades_by_security");
  assert.equal(shownTable({ panels: { main: { table: "gone" } } }, { table: "gone" }, tables), "trades");
  assert.equal(toWorkspace({ plugin: "Y Bar" }, shownTable(showing, {}, tables)).panels.main.table, "trades_by_security");
});

const tab = (...tabs) => ({ type: "tab-layout", tabs, selected: 0 });
const split = (orientation, sizes, ...children) => ({ type: "split-layout", orientation, sizes, children });

test("the view setting is JSON or nothing", () => {
  assert.deepEqual(parseView('{"a":1}'), { a: 1 });
  assert.equal(parseView(""), null);
  assert.equal(parseView("[1]"), null);
  assert.equal(parseView("{nope"), null);
  assert.equal(parseView(undefined), null);
});

test("a single panel's keys become a workspace", () => {
  const token = toWorkspace({ plugin: "Y Bar", group_by: ["a"], settings: true, version: "5.10.0" }, "data");
  assert.deepEqual(token, { panels: { main: { plugin: "Y Bar", group_by: ["a"], table: "data" } }, layout: tab("main"), active: "main" });
  assert.equal(toWorkspace({ table: "t" }, "data").panels.main.table, "t");
  const full = { panels: { x: { table: "t" } } };
  assert.equal(toWorkspace(full, "data"), full);
  assert.equal(toWorkspace("text", "data"), null);
});

test("the definition gives the starting panel", () => {
  const token = definitionToken({ plugin: "Treemap", group_by: ["a", "b"], columns: { Size: "v" }, settings: true, ignored: 1 }, ["t1", "t2"]);
  assert.deepEqual(token.panels.main, { table: "t1", title: "t1", plugin: "Treemap", group_by: ["a", "b"], columns: { Size: "v" } });
  assert.equal(token.active, "main");
  assert.equal(definitionToken({ table: "t2", title: "Mine" }, ["t1", "t2"]).panels.main.title, "Mine");
  assert.equal(definitionToken({}, []), null);
});

test("a layout loses only the panels that are gone", () => {
  const layout = split("horizontal", [0.5, 0.25, 0.25], tab("a"), tab("b", "c"), tab("d"));
  assert.deepEqual(pruneLayout(layout, new Set(["a", "c", "d"])), split("horizontal", [0.5 / 1, 0.25 / 1, 0.25 / 1].map((size, i) => [0.5, 0.25, 0.25][i] / 1), tab("a"), { ...tab("c"), selected: 0 }, tab("d")));
  assert.deepEqual(pruneLayout(layout, new Set(["a"])), tab("a"));
  assert.equal(pruneLayout(layout, new Set()), null);
  assert.deepEqual(pruneLayout(split("vertical", [3, 1], tab("a"), tab("b")), new Set(["a", "b"])).sizes, [0.75, 0.25]);
});

test("panels whose table vanished are dropped, derived tables are kept while their source lives", () => {
  const token = {
    panels: { a: { table: "t1" }, b: { table: "gone" }, c: { table: "by_region" }, d: { table: "orphan" } },
    layout: split("horizontal", [1, 1, 1, 1], tab("a"), tab("b"), tab("c"), tab("d")),
    derived_tables: { by_region: { table: "t1" }, orphan: { table: "gone" } },
    masters: ["a", "b"],
    active: "b",
  };
  const { token: kept, dropped } = prune(token, ["t1"]);
  assert.deepEqual(dropped.sort(), ["b", "d"]);
  assert.deepEqual(Object.keys(kept.panels), ["a", "c"]);
  assert.deepEqual(Object.keys(kept.derived_tables), ["by_region"]);
  assert.deepEqual(kept.masters, ["a"]);
  assert.equal(kept.active, undefined);
  assert.deepEqual(kept.layout.children.length, 2);
});

test("columns that no longer exist are taken out of a panel", () => {
  const token = {
    panels: {
      main: {
        table: "t",
        columns: ["a", "gone", null, "calc"],
        group_by: ["a", "gone"],
        split_by: ["gone"],
        sort: [["gone", "asc"], ["a", "desc"]],
        filter: [["gone", "==", 1], ["a", ">", 2]],
        aggregates: { a: "sum", gone: "avg" },
        columns_config: { a: {}, gone: {} },
        expressions: { calc: '"a" * 2' },
      },
    },
  };
  const { token: clean, dropped } = sanitize(token, new Map([["t", { a: "integer", b: "string" }]]));
  const panel = clean.panels.main;
  assert.deepEqual(panel.columns, ["a", null, "calc"]);
  assert.deepEqual(panel.group_by, ["a"]);
  assert.deepEqual(panel.split_by, []);
  assert.deepEqual(panel.sort, [["a", "desc"]]);
  assert.deepEqual(panel.filter, [["a", ">", 2]]);
  assert.deepEqual(panel.aggregates, { a: "sum" });
  assert.deepEqual(panel.columns_config, { a: {} });
  assert.ok(dropped.length >= 6);
  const untouched = sanitize(token, new Map());
  assert.equal(untouched.token.panels.main.columns.length, 4);
});

test("a view that is too large is saved without its styles, then not at all", () => {
  const styles = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`column_${i}`, { fg_color: "#ff0000", note: "x".repeat(40) }]));
  const token = { panels: { main: { table: "t", columns: ["a"], columns_config: styles, plugin_config: { size: 1 } } }, palette: { "--psp-user--color-1": "#fff" } };
  const small = fit({}, token);
  assert.deepEqual(small.dropped, ["palette", "columns_config"]);
  assert.equal(JSON.parse(small.view).panels.main.columns_config, undefined);
  assert.equal(JSON.parse(small.view).panels.main.plugin_config.size, 1);
  assert.ok(small.view.length <= MAX_VIEW_CHARS);
  const roomy = fit({}, { panels: { main: { table: "t" } } });
  assert.deepEqual(roomy.dropped, []);
  const huge = { panels: { main: { table: "t", columns: Array.from({ length: 5000 }, (_, i) => `column_number_${i}`) } } };
  assert.equal(fit({}, huge), null);
  assert.equal(fit({ other: "y".repeat(40000) }, { panels: { main: { table: "t" } } }, 32 * 1024), null);
});

test("the size is counted in bytes of JSON", () => {
  assert.equal(jsonSize({ a: "é" }), 10);
});

test("a definition that names a table the data lacks starts as a plain grid of the first table", () => {
  const token = definitionToken({ table: "trades", plugin: "Y Bar", group_by: ["desk"], columns: ["notional"] }, ["data"]);
  assert.deepEqual(token.panels.main, { table: "data", title: "data" });
  assert.equal(definitionToken({ table: "data", plugin: "Y Bar" }, ["data"]).panels.main.plugin, "Y Bar");
});

test("a view with keys the viewer does not know is named, key by key", () => {
  assert.deepEqual(unknownViewKeys({ plugin: "Y Bar", group_by: ["desk"], columns: ["notional"], settings: true }), []);
  assert.deepEqual(unknownViewKeys({ plugin: "Y Bar", settings: { groupBy: ["desk"] } }), ["settings"]);
  assert.deepEqual(unknownViewKeys({ type: "y_bar", row_pivots: ["desk"] }), ["type", "row_pivots"]);
  assert.deepEqual(unknownViewKeys({ panels: { main: { table: "t", plugin: "Datagrid", version: "5.10.0" }, side: { table: "t", groupBy: ["x"] } }, layout: {} }), ["panels.side.groupBy"]);
  assert.deepEqual(unknownViewKeys({ plugin: "Datagrid", extra_saved_key: 1 }, ["plugin", "extra_saved_key"]), []);
});

test("an empty plugin means the default chart, and a name in another case is the plugin of that name", () => {
  const names = ["Datagrid", "Y Bar", "X/Y Scatter"];
  assert.deepEqual(normalizePlugin({ plugin: "", columns: ["a"] }, names), { columns: ["a"] });
  assert.deepEqual(normalizePlugin({ panels: { main: { plugin: "", table: "t" } }, layout: {} }, names), { panels: { main: { table: "t" } }, layout: {} });
  assert.deepEqual(normalizePlugin({ plugin: "datagrid" }, names), { plugin: "Datagrid" });
  assert.deepEqual(normalizePlugin({ plugin: "y bar" }, names), { plugin: "Y Bar" });
  assert.deepEqual(normalizePlugin({ plugin: "Table" }, names), { plugin: "Table" });
  assert.equal(normalizePlugin(null, names), null);
});

test("a fallback view sets every key, so nothing of a refused view stays", () => {
  const token = completeToken({ panels: { main: { table: "t", columns: ["a"] } } }, new Map([["t", { a: "float", b: "string" }]]));
  assert.deepEqual(token.panels.main, { plugin: "Datagrid", group_by: [], split_by: [], sort: [], filter: [], expressions: {}, aggregates: {}, plugin_config: {}, columns_config: {}, table: "t", columns: ["a"] });
  assert.deepEqual(completeToken({ panels: { main: { table: "t", plugin: "Y Bar" } } }, new Map([["t", { a: "float", b: "string" }]])).panels.main.columns, ["a", "b"]);
  assert.deepEqual(completeToken({ panels: { main: { table: "u" } } }).panels.main.columns, undefined);
});

test("a chart with several slots takes its columns by slot name and the viewer gets them in order", () => {
  const plain = {
    panels: {
      main: { table: "t", plugin: "X/Y Scatter", columns: { "X Axis": "x", "Y Axis": "y", Size: "size", Tooltip: ["a", "b"] }, filter: [["venue", "is null"], ["desk", "in", ["A", "B"]], ["qty", ">", 5]] },
      bars: { table: "t", plugin: "Y Bar", columns: ["notional"] },
    },
    derived_tables: { d: { table: "t", columns: ["x", "y"], filter: [["venue", "is not null"]] } },
  };
  const engine = toEngine(plain);
  assert.deepEqual(engine.panels.main.columns, ["x", "y", null, "size", null, "a", "b"]);
  assert.deepEqual(engine.panels.main.filter, [["venue", "is null", null], ["desk", "in", ["A", "B"]], ["qty", ">", 5]]);
  assert.deepEqual(engine.panels.bars.columns, ["notional"]);
  assert.deepEqual(engine.derived_tables.d, { table: "t", columns: ["x", "y"], filter: [["venue", "is not null", null]] });
  assert.deepEqual(fromEngine(engine), plain);
  assert.deepEqual(toEngine(toEngine(plain)), engine);
  assert.deepEqual(engineColumns({ "X Axis": "x", "Y Axis": "y" }, slotsOf("X/Y Scatter")), ["x", "y"]);
  assert.deepEqual(plainColumns(["o", null, "h"], slotsOf("Candlestick")), { Open: "o", High: "h" });
  assert.equal(slotsOf("Y Bar"), null);
  assert.equal(toEngine(null), null);
});

test("a view whose columns have the wrong form for its plugin is named", () => {
  assert.deepEqual(columnProblems({ plugin: "X/Y Scatter", columns: { "X Axis": "x", "Y Axis": "y", Tooltip: ["a"] } }), []);
  assert.deepEqual(columnProblems({ plugin: "Y Bar", columns: ["a"] }), []);
  assert.deepEqual(columnProblems({ group_by: ["a"] }), []);
  assert.match(columnProblems({ plugin: "X/Y Scatter", columns: ["x", "y"] })[0], /^columns of X\/Y Scatter is an object by slot \(X Axis, Y Axis, Color, Size, Label, Tooltip\)/);
  assert.equal(columnProblems({ plugin: "X/Y Scatter", columns: { Width: "x" } }).length, 1);
  assert.equal(columnProblems({ plugin: "X/Y Scatter", columns: { Tooltip: "a" } }).length, 1);
  assert.match(columnProblems({ panels: { main: { plugin: "Y Bar", columns: { "Y Axis": "a" } } } })[0], /^panels\.main: columns of Y Bar is a list/);
});

test("the view that leaves the viewer holds no null", () => {
  const saved = {
    panels: { main: { table: "t", title: null, theme: null, group_by_depth: null, columns: ["a", null, "b"], filter: [["a", "in", ["x", null]]], windows: { w: { column: "a", aggregate: "avg", rows: 3, order_by: null } } } },
    layout: null,
  };
  const plain = fromEngine(saved);
  assert.deepEqual(plain, { panels: { main: { table: "t", columns: ["a", "b"], filter: [["a", "in", ["x"]]], windows: { w: { column: "a", aggregate: "avg", rows: 3 } } } } });
  assert.ok(!JSON.stringify(plain).includes("null"));
  assert.deepEqual(plainFilter(["a", "==", 1]), ["a", "==", 1]);
  assert.deepEqual(dropNulls([{ a: null, b: 1 }]), [{ b: 1 }]);
});
