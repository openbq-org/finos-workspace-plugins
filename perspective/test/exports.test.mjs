import assert from "node:assert/strict";
import { test } from "node:test";
import { fitTables, panelView } from "../src/actions.js";
import { buildContext, CELL_CHARS, exportsFor, fitRows, IMAGE_EXPORT, leafRows, limitContext, readableRows, trimCell, trimRows } from "../src/exports.js";
import { jsonSize } from "../src/view.js";

test("long cells are cut for the agent", () => {
  assert.equal(trimCell("x".repeat(CELL_CHARS + 50)).length, CELL_CHARS + 1);
  assert.equal(trimCell(5), 5);
  assert.deepEqual(trimRows([{ a: "y".repeat(500), b: 1 }])[0].b, 1);
});

test("the agent's context shrinks from the last table's sample, then the view", () => {
  const context = {
    tables: [
      { name: "a", schema: {}, rows: 1, sample: [{ v: "x".repeat(400) }] },
      { name: "b", schema: {}, rows: 1, sample: [{ v: "y".repeat(400) }] },
    ],
    panels: [],
    view: { panels: { main: { table: "a" } } },
  };
  const limited = limitContext(context, jsonSize(context) - 100);
  assert.equal(limited.tables[0].sample.length, 1);
  assert.equal(limited.tables[1].sample, undefined);
  assert.equal(limited.view.panels.main.table, "a");
  const tiny = limitContext(context, 100);
  assert.equal(tiny.view, undefined);
  assert.notEqual(tiny, context);
});

test("a static widget holds as many rows as fit", () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({ id: i, text: "a".repeat(100) }));
  const { tables, limit } = fitTables({ t: { rows, schema: {} }, u: { rows: rows.slice(0, 10), schema: {} } }, 50 * 1024);
  assert.ok(jsonSize({ tables }) <= 50 * 1024);
  assert.ok(limit < 5000);
  assert.equal(tables.t.rows.length, limit);
  assert.equal(rows.length, 5000);
  assert.equal(fitTables({ t: { rows: rows.slice(0, 3), schema: {} } }).tables.t.rows.length, 3);
});

test("the view of a static widget is its main panel without the styles", () => {
  const token = { panels: { other: { table: "x" }, main: { table: "t", plugin: "Y Bar", group_by: ["a"], columns: ["v"], columns_config: { v: {} }, plugin_config: { z: 1 }, version: "5.10.0", theme: "Pro" } } };
  assert.deepEqual(panelView(token), { table: "t", plugin: "Y Bar", theme: "Pro", columns: ["v"], group_by: ["a"] });
  assert.deepEqual(panelView({ panels: { first: { table: "t" } } }), { table: "t" });
  assert.equal(panelView({ panels: {} }), null);
});

test("exports are offered once the card has loaded, and a chart adds its image", async () => {
  let card = null;
  const viewer = {
    save: async () => ({ plugin: "Datagrid" }),
    getSelection: async () => null,
    export: async ({ method }) => `exported ${method}`,
  };
  const exports = exportsFor(() => card);
  assert.deepEqual(await exports.exportOptions(), []);
  assert.equal(await exports.exportData("csv"), null);
  assert.equal(await exports.copilotContext(), null);
  card = { isLoaded: () => true, viewer, source: { hosted: () => [], tableOf: async () => null, schemas: () => new Map() }, lastError: () => null };
  const grid = await exports.exportOptions();
  assert.ok(grid.every((option) => !("method" in option)));
  assert.ok(!grid.some((option) => option.id === IMAGE_EXPORT.id));
  assert.equal(await exports.exportData("csv-all"), "exported csv-all");
  assert.equal(await exports.exportData("image"), "exported plugin");
  assert.equal(await exports.exportData("nope"), null);
  viewer.save = async () => ({ plugin: "Y Bar" });
  viewer.getSelection = async () => ({ rows: 1 });
  const chart = await exports.exportOptions();
  assert.ok(chart.some((option) => option.id === "image"));
  assert.ok(chart.some((option) => option.id === "csv-selected"));
  assert.ok(chart.length <= 16);
});

test("the context lists every table with its schema, size and a sample", async () => {
  const table = {
    schema: async () => ({ a: "integer" }),
    size: async () => 3,
    view: async () => ({ to_json: async () => [{ a: 1 }], delete: async () => {} }),
  };
  const card = {
    viewer: { saveWorkspace: async () => ({ panels: { main: { table: "t", plugin: "Datagrid" } } }) },
    source: { hosted: () => ["t", "missing"], tableOf: async (name) => (name === "t" ? table : null), schemas: () => new Map() },
    lastError: () => "It broke.",
  };
  const context = await buildContext(card);
  assert.deepEqual(context.tables, [{ name: "t", schema: { a: "integer" }, rows: 3, sample: [{ a: 1 }] }]);
  assert.deepEqual(context.panels, [{ id: "main", table: "t", plugin: "Datagrid" }]);
  assert.equal(context.error, "It broke.");
});

test("the agent's rows of a grouped view are its leaves, with the groups as columns", () => {
  const rows = [
    { __ROW_PATH__: [], notional: 30 },
    { __ROW_PATH__: ["Tech"], notional: 20 },
    { __ROW_PATH__: ["Tech", "AAPL"], notional: 20 },
    { __ROW_PATH__: ["Energy"], notional: 10 },
    { __ROW_PATH__: ["Energy", "XOM"], notional: 10 },
  ];
  assert.deepEqual(leafRows(rows, ["sector", "symbol"]), [
    { sector: "Tech", symbol: "AAPL", notional: 20 },
    { sector: "Energy", symbol: "XOM", notional: 10 },
  ]);
  assert.deepEqual(leafRows([{ a: 1 }, { __ROW_PATH__: [], a: 2 }]), [{ a: 1 }, { a: 2 }]);
  assert.deepEqual(leafRows([{ __ROW_PATH__: ["NVDA"], symbol: 200551, size: 7 }], ["symbol"]), [{ symbol: "NVDA", size: 7 }]);
});

test("dates reach the agent as dates, and rows are cut to the byte limit", () => {
  const day = Date.UTC(2026, 10, 24);
  const stamp = Date.UTC(2026, 10, 24, 14, 31, 7);
  assert.deepEqual(readableRows([{ d: day, t: stamp, n: 3 }], { d: "date", t: "datetime", n: "integer" }), [{ d: "2026-11-24", t: "2026-11-24T14:31:07Z", n: 3 }]);
  assert.deepEqual(readableRows([{ d: null }], { d: "date" }), [{ d: null }]);
  const many = Array.from({ length: 1000 }, (_, i) => ({ i, text: "x".repeat(50) }));
  const cut = fitRows(many, 10 * 1024);
  assert.ok(cut.length < 1000 && cut.length > 0 && jsonSize(cut) <= 10 * 1024);
  assert.equal(fitRows(many).length, 1000);
});
