import assert from "node:assert/strict";
import { test } from "node:test";

import { experimental, liveApi, makeModel, mount, settle } from "./dom.mjs";
import plugin, { csvOf, gridColumns, gridRows, identifier, MAX_STATIC_BYTES, resultOf, schemaOf, SQL_PARAM, staticTableData } from "../src/sql.js";

const schema = { engine: "SQLite 3.50", tables: [{ name: "trades", columns: [{ name: "desk", type: "TEXT" }, { name: "qty", type: "INTEGER" }] }] };
const result = { schema, columns: [{ name: "desk", type: "TEXT" }, { name: "n", type: "" }], rows: [["FX", 3], ["Rates", 2]], truncated: false, elapsedMs: 4 };

test("answers become a result, a schema or an error", () => {
  assert.deepEqual(resultOf(result).rows, [["FX", 3], ["Rates", 2]]);
  assert.deepEqual(resultOf([{ a: 1, b: "x" }]), { columns: [{ name: "a", type: "" }, { name: "b", type: "" }], rows: [[1, "x"]], truncated: false, elapsedMs: null });
  assert.equal(resultOf({ error: "no such table" }).error, "no such table");
  assert.equal(resultOf({ schema }), null);
  assert.deepEqual(schemaOf({ schema }).tables[0].columns.map((c) => c.name), ["desk", "qty"]);
  assert.equal(schemaOf({}), null);
  assert.equal(identifier("trades"), "trades");
  assert.equal(identifier("My Table"), '"My Table"');
  assert.equal(csvOf(resultOf(result)), "desk,n\nFX,3\nRates,2");
  assert.equal(gridColumns(resultOf(result))[1].type, "numericColumn");
  assert.deepEqual(gridRows(resultOf(result))[0], { 0: "FX", 1: 3 });
});

test("SQL syntax highlighting mirrors the saved and edited text in the native editor", async () => {
  const initial = "SELECT 12";
  const model = makeModel({ data: { schema }, params: { [SQL_PARAM]: "" }, state: { sql: initial } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    const editor = el.querySelector("textarea.sx-editor");
    const highlight = el.querySelector(".sx-highlight");
    assert.equal(highlight.getAttribute("aria-hidden"), "true");
    assert.equal(editor.value, initial);
    assert.equal(highlight.textContent, initial);
    assert.equal(highlight.querySelector(".sx-token-keyword").textContent, "SELECT");
    assert.equal(highlight.querySelector(".sx-token-literal").textContent, "12");

    const updated = "select '<em>literal</em>', 42 -- edited";
    editor.value = updated;
    editor.dispatchEvent(new Event("input"));
    assert.equal(highlight.textContent, updated);
    assert.equal(highlight.querySelector(".sx-token-keyword").textContent, "select");
    assert.equal(highlight.querySelector(".sx-token-string").textContent, "'<em>literal</em>'");
    assert.equal(highlight.querySelector(".sx-token-literal").textContent, "42");
    assert.equal(highlight.querySelector(".sx-token-comment").textContent, "-- edited");
    assert.equal(highlight.querySelector("em"), null);

    const toggle = [...el.querySelectorAll(".sx-tool")].find((button) => button.textContent === "Hide editor");
    toggle.click();
    assert.equal(editor.hidden && highlight.hidden, true);
    toggle.click();
    assert.equal(editor.hidden || highlight.hidden, false);
    assert.equal(highlight.textContent, updated);
  } finally {
    abort.abort();
  }
});

test("Run writes the query to the sql body param, and the answer shows in the grid with the tables beside it", async () => {
  const model = makeModel({ data: { schema }, params: { [SQL_PARAM]: "" } });
  const { el, abort } = mount();
  const exposed = plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  assert.deepEqual([...el.querySelectorAll(".sx-name")].map((b) => b.textContent), ["trades"]);
  assert.equal(el.querySelector(".sx-engine").textContent, "SQLite 3.50");

  const editor = el.querySelector(".sx-editor");
  editor.value = "SELECT desk, count(*) AS n FROM trades GROUP BY desk";
  el.querySelector(".sx-run").click();
  assert.equal(model.values.params[SQL_PARAM], editor.value);
  assert.equal(el.querySelector(".sx-status").textContent, "Running…");
  assert.equal(el.querySelector(".sx-run").disabled, true);

  model.push("data", undefined);
  model.push("data", result);
  await settle();
  assert.match(el.querySelector(".sx-status").textContent, /^2 rows · 4 ms/);
  const api = await liveApi(el);
  assert.equal(api.getDisplayedRowCount(), 2);
  assert.ok(api.getGridOption("rowGroupPanelShow"));
  assert.deepEqual(await exposed.exportOptions().then((o) => o.map((x) => x.id)), ["csv", "json"]);
  assert.equal((await exposed.copilotContext()).rows, 2);

  model.push("data", { schema, error: "no such column: x" });
  assert.equal(el.querySelector(".sx-message").textContent, "no such column: x");
  abort.abort();
  assert.equal(model.listenerCount("change:data"), 0);
});

test("a card without the sql param, as one added on its own, runs on the organization's sql data source through the plugin's backend", async () => {
  const calls = [];
  const host = {
    async invoke(name, message) {
      calls.push([name, message]);
      if (name !== "core:backend:call") return [{}, []];
      if (message.route === "sql_schema") return [{ schema }, []];
      if (message.route === "sql_query") return [message.args.sql.includes("nothing") ? { error: "no such table: nothing" } : { columns: result.columns, rows: result.rows, truncated: false }, []];
      throw new Error(`unexpected route ${message.route}`);
    },
  };
  const model = makeModel({ params: {} });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host });
  try {
    await settle(50);
    assert.equal(el.querySelector(".sx-engine").textContent, "SQLite 3.50");
    assert.deepEqual([...el.querySelectorAll(".sx-name")].map((b) => b.textContent), ["trades"]);
    const editor = el.querySelector(".sx-editor");
    editor.value = "SELECT desk, count(*) AS n FROM trades GROUP BY desk";
    el.querySelector(".sx-run").click();
    await settle(300);
    const api = await liveApi(el);
    assert.equal(api.getDisplayedRowCount(), 2);
    assert.match(el.querySelector(".sx-status").textContent, /^2 rows/);
    assert.deepEqual(calls.filter(([name]) => name === "core:backend:call").map(([, m]) => m.route), ["sql_schema", "sql_query"]);
    assert.equal(calls.some(([name]) => name === "core:params:write"), false, "the query is not a param of the card");
    assert.deepEqual(model.writes.filter(([key]) => key === "params"), []);
    editor.value = "SELECT * FROM nothing";
    el.querySelector(".sx-run").click();
    await settle(100);
    assert.equal(el.querySelector(".sx-message").textContent, "no such table: nothing");
  } finally {
    abort.abort();
  }
});

test("a static copy keeps the columns and rows the table widget's artifact takes", () => {
  const long = "x".repeat(600);
  const many = { columns: [{ name: "site", type: "TEXT" }, { name: "n", type: "INTEGER" }, { name: "n", type: "INTEGER" }, { name: "a.b", type: "TEXT" }], rows: [...Array(1200)].map((_, i) => ["s", i, i, { at: i }]).concat([["s", 0, 0, long]]) };
  const data = staticTableData(resultOf(many));
  assert.deepEqual(data.columnDefs, [
    { field: "0", headerName: "site" },
    { field: "1", headerName: "n", type: "numericColumn" },
    { field: "2", headerName: "n", type: "numericColumn" },
    { field: "3", headerName: "a.b" },
  ]);
  assert.equal(data.rowData.length, 1000);
  assert.deepEqual(data.rowData[7], { 0: "s", 1: 7, 2: 7, 3: '{"at":7}' });
  assert.equal(staticTableData(resultOf({ ...many, rows: [["s", 0, 0, long]] })).rowData[0][3].length, 500);
  assert.equal(staticTableData(resultOf({ ...many, rows: [["s", Number.NaN, null, undefined]] })).rowData[0][1], null);
});

test("a static copy keeps the first 60 columns and stays under 380,000 bytes", () => {
  const wide = { columns: [...Array(80)].map((_, i) => ({ name: `c${i}`, type: "TEXT" })), rows: [...Array(1000)].map(() => [...Array(80)].map(() => "y".repeat(200))) };
  const data = staticTableData(resultOf(wide));
  assert.equal(data.columnDefs.length, 60);
  assert.deepEqual(Object.keys(data.rowData[0]), data.columnDefs.map((c) => c.field));
  const bytes = new TextEncoder().encode(JSON.stringify(data)).byteLength;
  assert.ok(bytes <= MAX_STATIC_BYTES, `${bytes} bytes`);
  assert.ok(data.rowData.length > 0 && data.rowData.length < 1000);
});

test("Create static widget adds a table of the last result, and says when there is none or the host refuses", async () => {
  const calls = [];
  let refuse = null;
  const host = {
    async invoke(name, message) {
      calls.push([name, message]);
      if (refuse) throw refuse;
      return [{ instanceId: "w1" }, []];
    },
  };
  const model = makeModel({ data: { schema }, params: { [SQL_PARAM]: "" } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host });
  try {
    const status = () => el.querySelector(".sx-status").textContent;
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "freeze" });
    await settle(20);
    assert.match(status(), /Run a query first/);
    assert.equal(calls.filter(([name]) => name === "core:dashboard:add-widget").length, 0);

    model.values.params = { [SQL_PARAM]: "SELECT desk, count(*) AS n FROM trades GROUP BY desk" };
    model.push("data", result);
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "freeze" });
    await settle(20);
    const added = calls.filter(([name]) => name === "core:dashboard:add-widget");
    assert.equal(added.length, 1);
    assert.deepEqual(added[0][1], { widget: "table", name: "trades query", data: { columnDefs: [{ field: "0", headerName: "desk" }, { field: "1", headerName: "n", type: "numericColumn" }], rowData: [{ 0: "FX", 1: 3 }, { 0: "Rates", 1: 2 }] } });
    assert.equal(status(), "Static widget created");

    refuse = new Error("the dashboard is read-only");
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "freeze" });
    await settle(20);
    assert.equal(status(), "the dashboard is read-only");
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "autosize" });
    await settle(20);
    assert.equal(calls.filter(([name]) => name === "core:dashboard:add-widget").length, 2);
  } finally {
    abort.abort();
  }
  assert.equal(model.listenerCount("msg:custom"), 0);
});

test("{{parameters}}: defined in the card, filled in as SQL literals, saved, and named when undefined", async () => {
  const { notifications } = await import("./dom.mjs");
  const model = makeModel({ data: { schema }, params: { [SQL_PARAM]: "" } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    const editor = el.querySelector(".sx-editor");
    editor.value = "SELECT * FROM trades WHERE desk = {{desk}} AND qty > {{min_qty}}";
    editor.dispatchEvent(new Event("input"));
    const badge = el.querySelector(".sx-missing");
    assert.equal(badge.hidden, false);
    assert.equal(badge.textContent, "2 undefined");
    assert.match(el.querySelector(".sx-preview").textContent, /^Not ready: define \{\{desk\}\}, \{\{min_qty\}\}/);
    el.querySelector(".sx-run").click();
    assert.match(el.querySelector(".sx-message").textContent, /Define the parameters \{\{desk\}\}, \{\{min_qty\}\}/);
    assert.equal(model.values.params[SQL_PARAM], "", "nothing ran");

    badge.click();
    const rows = el.querySelectorAll(".sx-param-row");
    assert.equal(rows.length, 2, "the badge seeds the editor with the missing names");
    const [, , defaultInput] = rows[1].querySelectorAll("input");
    const type = rows[1].querySelector("select");
    type.value = "number";
    type.dispatchEvent(new Event("change"));
    const again = el.querySelectorAll(".sx-param-row")[1].querySelectorAll("input")[2];
    again.value = "100";
    again.dispatchEvent(new Event("input"));
    const deskDefault = el.querySelectorAll(".sx-param-row")[0].querySelectorAll("input")[2];
    deskDefault.value = "O'Neil";
    deskDefault.dispatchEvent(new Event("input"));
    assert.ok(defaultInput);
    [...el.querySelectorAll(".sx-param-editor .sx-run")].find((b) => b.textContent === "Done").click();
    assert.equal(badge.hidden, true);
    assert.equal(el.querySelectorAll(".sx-params .sx-param").length, 2, "a control per parameter");

    assert.equal(el.querySelector(".sx-preview").textContent, "Runs as: SELECT * FROM trades WHERE desk = 'O''Neil' AND qty > 100", "the preview shows the query as it will run");
    editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
    assert.equal(model.values.params[SQL_PARAM], "SELECT * FROM trades WHERE desk = 'O''Neil' AND qty > 100");

    model.push("data", result);
    await settle();
    const min = el.querySelector('.sx-params [data-param="min_qty"]');
    min.value = "250";
    min.dispatchEvent(new Event("change"));
    assert.ok(el.querySelector(".sx-run").classList.contains("sx-stale"), "a changed parameter asks for a run");
    assert.equal(el.querySelector(".sx-status").textContent, "Changed: press Run");
    el.querySelector(".sx-run").click();
    assert.match(model.values.params[SQL_PARAM], /qty > 250$/);
    await settle(700);
    const state = model.get("state");
    assert.deepEqual(state.sqlParams.map((p) => [p.name, p.type]), [["desk", "text"], ["min_qty", "number"]]);
    assert.deepEqual(state.sqlValues, { min_qty: "250" });

    notifications.length = 0;
    model.push("data", result);
    await settle();
    el.querySelector(".sx-tool:nth-of-type(3)");
    [...el.querySelectorAll(".sx-tool")].find((b) => b.textContent === "Copy table").click();
    await settle();
    const copied = notifications.find(([name]) => name === "core:clipboard:write");
    assert.equal(copied?.[1].text.split("\n")[0], "desk\tn");
  } finally {
    abort.abort();
  }
});

test("SQL result aliases can link a cell's raw value to a declared dashboard parameter", async () => {
  const sql = 'SELECT desk AS "Desk name", desk_id AS "Desk.id", qty FROM trades';
  const groupBy = (field, paramName, valueField) => ({
    field,
    renderFn: ["cellOnClick"],
    renderFnParams: { actionType: "groupBy", groupBy: { paramName, valueField } },
  });
  const model = makeModel({
    params: { [SQL_PARAM]: sql, desk_filter: "" },
    definition: { columnsDefs: [groupBy("Desk name", "desk_filter", "Desk.id"), groupBy("qty", SQL_PARAM)] },
    data: { columns: ["Desk name", "Desk.id", "qty"], rows: [["Foreign exchange", "FX", 3]] },
  });
  const notices = [];
  const host = { async invoke(name, message) {
    if (name === "core:ui:notify") notices.push(message.text);
    return [{}, []];
  } };
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host });
  try {
    await settle();
    const api = await liveApi(el);
    const cell = (id) => el.querySelector(`.ag-center-cols-container [col-id="${id}"]`);
    assert.deepEqual(api.getAllGridColumns().map((column) => column.getColId()), ["0", "1", "2"]);
    assert.ok(cell("0").classList.contains("ag-table-chart-clickable"));
    assert.equal(cell("0").textContent, "Foreign exchange");
    assert.equal(cell("1").classList.contains("ag-table-chart-clickable"), false);
    cell("1").click();
    await settle();
    assert.deepEqual(model.get("params"), { [SQL_PARAM]: sql, desk_filter: "" });
    cell("0").click();
    await settle();
    assert.deepEqual(model.get("params"), { [SQL_PARAM]: sql, desk_filter: "FX" });
    cell("2").click();
    await settle();
    assert.deepEqual(model.get("params"), { [SQL_PARAM]: sql, desk_filter: "FX" });
    assert.deepEqual(notices, ["sql is reserved for the SQL query."]);
  } finally {
    abort.abort();
  }
});

test("a backend that names the param query gets the query there, and one long text shows as text", async () => {
  const model = makeModel({ data: { schema }, params: { query: "" } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    const editor = el.querySelector(".sx-editor");
    editor.value = "SELECT summary FROM notes";
    el.querySelector(".sx-run").click();
    assert.equal(model.values.params.query, "SELECT summary FROM notes");
    const long = `# Summary\n\n${"The desk traded more this week. ".repeat(6)}`;
    model.push("data", { columns: [{ name: "summary", type: "TEXT" }], rows: [[long]] });
    await settle();
    assert.ok(el.querySelector(".sx-markdown"), "a single long text is not a grid");
    assert.equal(el.querySelector(".sx-markdown h1, .sx-markdown h2, .sx-markdown strong")?.textContent ?? el.querySelector(".sx-markdown").textContent.slice(0, 7), "Summary");
  } finally {
    abort.abort();
  }
});

test("serverSide: the first answer is the first page, and a sort is AG Grid's request sent with core:data:query", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => ({ id: `T${i}`, qty: i }));
  const definition = {
    serverSide: true,
    pageSize: 50,
    columnsDefs: [{ field: "id", renderFn: "cellOnClick", renderFnParams: { actionType: "groupBy", groupBy: { paramName: "selected_trade" } } }],
  };
  const columnDefs = [{ headerName: "Trade", children: [{ field: "id", colId: "trade_id" }, { field: "qty" }] }];
  const model = makeModel({ data: { schema }, params: { [SQL_PARAM]: "", selected_trade: "" }, definition });
  const set = model.set.bind(model);
  const runs = [];
  model.set = (key, value) => {
    const before = model.values.params;
    set(key, value);
    if (key !== "params" || before[SQL_PARAM] === value[SQL_PARAM]) return;
    runs.push(value[SQL_PARAM]);
    setTimeout(() => model.push("data", { schema, columnDefs, rowData: rows.slice(0, 50), rowCount: rows.length }), 5);
  };
  const asked = [];
  const host = {
    async invoke(name, message) {
      if (name !== "core:data:query") return experimental.invoke(name, message);
      asked.push(message.body);
      const sorted = message.body.sortModel?.[0]?.sort === "desc" ? [...rows].reverse() : rows;
      return [{ schema, rowData: sorted.slice(message.body.startRow, message.body.endRow), rowCount: rows.length }, []];
    },
  };
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host });
  try {
    el.querySelector(".sx-editor").value = "SELECT id, qty FROM trades";
    el.querySelector(".sx-run").click();
    await settle(300);
    assert.deepEqual(runs, ["SELECT id, qty FROM trades"]);
    assert.equal(asked.length, 0, "the run, and no request for the first page");
    assert.match(el.querySelector(".sx-status").textContent, /^250 rows, paged on the server/);
    const api = await liveApi(el);
    assert.equal(api.getGridOption("rowModelType"), "serverSide");
    assert.equal(api.getGridOption("cacheBlockSize"), 50);
    assert.equal(api.getDisplayedRowAtIndex(0)?.data?.id, "T0");
    const tradeCell = el.querySelector('.ag-center-cols-container [row-index="0"] [col-id="trade_id"]');
    assert.ok(tradeCell.classList.contains("ag-table-chart-clickable"));
    tradeCell.click();
    await settle();
    assert.deepEqual(model.get("params"), { [SQL_PARAM]: "SELECT id, qty FROM trades", selected_trade: "T0" });
    assert.deepEqual(runs, ["SELECT id, qty FROM trades"]);
    assert.equal(asked.length, 0);

    api.applyColumnState({ state: [{ colId: "qty", sort: "desc" }] });
    await settle(400);
    const last = asked.at(-1);
    assert.equal("sql" in last, false, "the host adds the query, which is the widget's own param");
    assert.deepEqual(last.sortModel, [{ colId: "qty", sort: "desc" }]);
    assert.equal(last.startRow, 0);
    assert.equal(api.getDisplayedRowAtIndex(0)?.data?.id, "T249");
  } finally {
    abort.abort();
  }
});

test("the tables panel is named, always starts collapsed, explains itself when empty, resizes and hides from the card's menu", async () => {
  const model = makeModel({ data: { columns: ["a"], rows: [[1]] }, params: { [SQL_PARAM]: "" } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    const root = el.querySelector(".sx");
    const body = el.querySelector(".sx-body");
    const toggle = el.querySelector(".sx-tables-toggle");
    const list = el.querySelector(".sx-tables-list");
    const splitter = el.querySelector(".sx-splitter");
    assert.equal(el.querySelector(".sx-tables-title").textContent, "Tables");
    assert.equal(root.dataset.tables, "collapsed", "the panel starts collapsed");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.match(list.textContent, /did not send its tables/);
    assert.match(list.textContent, /click one to insert its name into the query/);
    assert.match(list.textContent, /Show or hide tables/);

    el.querySelector(".sx-tables-title").click();
    assert.equal(root.dataset.tables, "open", "the collapsed rail opens the panel");
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    model.push("data", result);
    await settle();
    assert.deepEqual([...list.querySelectorAll(".sx-name")].map((b) => b.textContent), ["trades"]);
    toggle.click();
    assert.equal(root.dataset.tables, "collapsed");

    toggle.click();
    Object.defineProperty(body, "clientWidth", { value: 800, configurable: true });
    el.querySelector(".sx-tables").getBoundingClientRect = () => ({ width: 180 });
    splitter.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    assert.equal(splitter.getAttribute("aria-valuenow"), "196");
    assert.equal(body.style.getPropertyValue("--sx-tables-width"), "min(196px, calc(100% - 200px))");
    splitter.dispatchEvent(new MouseEvent("pointerdown", { button: 0, clientX: 100, bubbles: true }));
    splitter.dispatchEvent(new MouseEvent("pointermove", { clientX: 1000, bubbles: true }));
    assert.equal(splitter.getAttribute("aria-valuenow"), "600", "the editor keeps 200px");
    splitter.dispatchEvent(new MouseEvent("pointermove", { clientX: 0, bubbles: true }));
    assert.equal(splitter.getAttribute("aria-valuenow"), "120");
    splitter.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    splitter.dispatchEvent(new MouseEvent("pointermove", { clientX: 500, bubbles: true }));
    assert.equal(splitter.getAttribute("aria-valuenow"), "120", "the drag ends on release");

    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "tables" });
    assert.equal(root.dataset.tables, "hidden");
    await settle(700);
    assert.deepEqual(
      (({ tablesHidden, tablesWidth }) => ({ tablesHidden, tablesWidth }))(model.get("state")),
      { tablesHidden: true, tablesWidth: 120 },
    );
    assert.equal(Object.hasOwn(model.get("state"), "tablesCollapsed"), false, "opening the panel is not saved");
  } finally {
    abort.abort();
  }

  const reopened = makeModel({ data: { schema }, params: { [SQL_PARAM]: "" }, state: model.get("state") });
  const second = mount();
  plugin.initialize({ model: reopened });
  await plugin.render({ model: reopened, el: second.el, signal: second.abort.signal, experimental });
  try {
    const root = second.el.querySelector(".sx");
    assert.equal(root.dataset.tables, "hidden");
    assert.equal(second.el.querySelector(".sx-body").style.getPropertyValue("--sx-tables-width"), "min(120px, calc(100% - 200px))");
    reopened.emit("msg:custom", { kind: "workspace-event", name: "action", id: "tables" });
    assert.equal(root.dataset.tables, "open");
    second.el.querySelector(".sx-splitter").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    assert.equal(second.el.querySelector(".sx-body").style.getPropertyValue("--sx-tables-width"), "");
    await settle(700);
    assert.equal(reopened.get("state").tablesHidden, undefined);
    assert.equal(reopened.get("state").tablesWidth, undefined);
  } finally {
    second.abort.abort();
  }

  const third = mount();
  const listed = makeModel({ data: { schema }, params: { [SQL_PARAM]: "" }, state: { ...reopened.get("state"), tablesCollapsed: false } });
  plugin.initialize({ model: listed });
  await plugin.render({ model: listed, el: third.el, signal: third.abort.signal, experimental });
  try {
    assert.deepEqual([...third.el.querySelectorAll(".sx-name")].map((b) => b.textContent), ["trades"]);
    assert.equal(third.el.querySelector(".sx").dataset.tables, "collapsed", "a panel with tables, left open last time, starts collapsed");
  } finally {
    third.abort.abort();
  }
});

test("the card's Chart toggle shows a chart of the result, follows the next query, and is saved with the card", async () => {
  const model = makeModel({ data: result, params: { [SQL_PARAM]: "SELECT desk, count(*) AS n FROM trades GROUP BY desk" } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    await settle();
    const api = await liveApi(el);
    const chartEl = el.querySelector(".ag-table-chart-chart");
    assert.equal(chartEl.style.visibility, "hidden", "the table shows first");
    assert.equal(api.getChartModels().length, 0);

    model.push("config", { ...model.get("config"), chart: true });
    await settle(300);
    let [chart] = api.getChartModels();
    assert.ok(chart, "the Chart toggle draws the result");
    assert.equal(chartEl.style.visibility, "visible");
    assert.equal(el.querySelector(".sx-grid").style.visibility, "hidden");
    const rangeOf = ({ cellRange: { rowStartIndex, rowEndIndex, columns } }) => ({ rowStartIndex, rowEndIndex, columns });
    assert.deepEqual(rangeOf(chart), { rowStartIndex: null, rowEndIndex: null, columns: ["0", "1"] }, "every row of the result");

    const rows = Array.from({ length: 150 }, (_, i) => [`D${i}`, i, i * 2]);
    model.push("data", { schema, columns: [{ name: "desk", type: "TEXT" }, { name: "qty", type: "INTEGER" }, { name: "twice", type: "INTEGER" }], rows, truncated: false, elapsedMs: 3 });
    await settle(500);
    [chart] = api.getChartModels();
    assert.equal(api.getChartModels().length, 1);
    assert.deepEqual(rangeOf(chart), { rowStartIndex: null, rowEndIndex: null, columns: ["0", "1", "2"] }, "the next query's columns and all its rows, not only the grid's first page");
    await settle(700);
    assert.equal(model.get("state").chartView.open, true, "the chart is saved with the card");

    model.push("config", { ...model.get("config"), chart: false });
    await settle(100);
    assert.equal(chartEl.style.visibility, "hidden", "the Chart toggle shows the table again");
    assert.equal(el.querySelector(".sx-grid").style.visibility, "visible");
  } finally {
    abort.abort();
  }
});
