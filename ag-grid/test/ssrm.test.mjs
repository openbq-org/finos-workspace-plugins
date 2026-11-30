import assert from "node:assert/strict";
import { test } from "node:test";

import { liveApi, makeModel, mount, settle } from "./dom.mjs";
import plugin, { answerOf, createDatasource, optionsFor, PIVOT_SEPARATOR, ssrmRowId } from "../src/ssrm.js";

const columnDefs = [{ field: "id" }, { field: "desk", filter: "agTextColumnFilter" }, { field: "qty", type: "numericColumn" }];
const rows = Array.from({ length: 250 }, (_, i) => ({ id: `T${i}`, desk: ["FX", "Rates"][i % 2], qty: i }));

function backend(request) {
  if (!("startRow" in request)) return { columnDefs };
  return { rowData: rows.slice(request.startRow, request.endRow), rowCount: rows.length };
}

function refusal(name, message) {
  return Object.assign(new Error(message), { name });
}

function hostOf({ answer = backend, refuse = null } = {}) {
  const requests = [];
  const experimental = {
    async invoke(name, message) {
      if (name !== "core:data:query") return [{}, []];
      requests.push(message.body);
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (refuse) throw refuse;
      return [answer(message.body), []];
    },
  };
  return { requests, experimental };
}

test("an answer becomes the rows of a block, or the reason it failed", () => {
  assert.deepEqual(answerOf({ rowData: [{ a: 1 }], rowCount: 1 }), { success: { rowData: [{ a: 1 }], rowCount: 1 } });
  assert.deepEqual(answerOf({ rowData: [], pivotResultFields: ["x|y"] }).success.pivotResultFields, ["x|y"]);
  assert.equal(answerOf({ error: "no" }).error, "no");
  assert.match(answerOf({ columnDefs }).error, /no rowData/);
  assert.match(answerOf([1]).error, /object/);
});

test("the grid pages on the server, one request at a time, with the panels on", () => {
  const options = optionsFor({ model: makeModel({}), definition: { pageSize: 50, wsRowIdColumn: "id" }, columnDefs, datasource: {} });
  assert.equal(options.rowModelType, "serverSide");
  assert.equal(options.maxConcurrentDatasourceRequests, 1);
  assert.equal(options.cacheBlockSize, 50);
  assert.equal(options.paginationPageSize, 50);
  assert.equal(options.serverSidePivotResultFieldSeparator, PIVOT_SEPARATOR);
  assert.equal(options.pivotPanelShow, "always");
  assert.equal(options.rowGroupPanelShow, "always");
  assert.equal(typeof options.getRowId, "function");
  assert.equal(optionsFor({ model: makeModel({}), definition: {}, columnDefs, datasource: {} }).getRowId, undefined);
});

test("row ids of server-side rows carry their group route", () => {
  const getRowId = ssrmRowId("id");
  const api = { getRowGroupColumns: () => [{ getColDef: () => ({ field: "desk" }) }] };
  assert.equal(getRowId({ api, data: { id: "T1" }, level: 1, parentKeys: ["FX"] }), "FX/T1");
  assert.equal(getRowId({ api, data: { desk: "FX" }, level: 0, parentKeys: [] }), "FX");
});

test("each request goes to the endpoint as the JSON body with core:data:query, and its answer fills the block", async () => {
  const host = hostOf();
  const model = makeModel({ data: { columnDefs }, definition: { pageSize: 100 } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host.experimental });
  await settle(300);

  assert.ok(host.requests.length >= 1);
  const first = host.requests[0];
  assert.equal(first.startRow, 0);
  assert.equal(first.endRow, 100);
  assert.deepEqual(first.groupKeys, []);
  assert.equal("seq" in first, false);
  assert.equal("event" in first, false);
  const api = await liveApi(el);
  assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T0");
  assert.equal(el.querySelector(".ag-strip").textContent, "");
  assert.deepEqual(model.writes.filter(([key]) => key === "params"), []);

  api.setFilterModel({ desk: { filterType: "text", type: "equals", filter: "FX" } });
  await settle(300);
  assert.deepEqual(host.requests.at(-1).filterModel, { desk: { filterType: "text", type: "equals", filter: "FX" } });
  assert.equal(api.getDisplayedRowAtIndex(0).data.desk, "FX");
  abort.abort();
});

test("a definition that names a table reads its columns and every block from the plugin's backend, not the endpoint", async () => {
  const calls = [];
  const experimental = {
    async invoke(name, message) {
      calls.push([name, message]);
      if (name !== "core:backend:call") return [{}, []];
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (message.route === "ssrm_columns") return [{ engine: "SQLite", table: message.args.table, columns: [{ name: "id", type: "TEXT", kind: "text" }, { name: "traded", type: "DATE", kind: "date" }, { name: "qty", type: "INTEGER", kind: "number" }] }, []];
      const request = JSON.parse(message.args.request);
      const matching = request.filterModel.id ? rows.filter((r) => r.id === request.filterModel.id.filter) : rows;
      return [{ rows: matching.slice(request.startRow, request.endRow), rowCount: matching.length }, []];
    },
  };
  const model = makeModel({ data: { columnDefs: [{ field: "ignored" }] }, definition: { table: "trades", pageSize: 100 } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  await settle(300);
  try {
    const api = await liveApi(el);
    assert.deepEqual(api.getColumns().map((c) => [c.getColId(), c.getColDef().filter]), [["id", "agTextColumnFilter"], ["traded", "agDateColumnFilter"], ["qty", "agNumberColumnFilter"]]);
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T0");
    assert.equal(calls.some(([name]) => name === "core:data:query"), false, "the endpoint is not asked");
    const routes = calls.filter(([name]) => name === "core:backend:call").map(([, m]) => m);
    assert.deepEqual(routes[0], { route: "ssrm_columns", args: { table: "trades" } });
    assert.equal(routes[1].route, "ssrm_rows");
    assert.equal(routes[1].args.table, "trades");
    assert.deepEqual(JSON.parse(routes[1].args.request).groupKeys, []);
    api.setFilterModel({ id: { filterType: "text", type: "equals", filter: "T7" } });
    await settle(300);
    assert.equal(api.getDisplayedRowCount(), 1);
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T7");
  } finally {
    abort.abort();
  }
});

test("a refused query and an error answer fail the block in words", async () => {
  const failures = [];
  const strip = [];
  const params = (request) => ({ request, success: () => failures.push("success"), fail: () => failures.push("fail") });

  const refused = hostOf({ refuse: refusal("unavailable", "the widget's endpoint takes no body, because its method is not POST") });
  const { queryEndpoint } = await import("../src/requests.js");
  createDatasource({ query: (body) => queryEndpoint(refused.experimental, body), say: (t) => strip.push(t) }).getRows(params({ startRow: 0, endRow: 10 }));
  await settle(30);
  assert.deepEqual(failures, ["fail"]);
  assert.match(strip.at(-1), /method is not POST/);

  createDatasource({ query: async () => ({ error: "no such desk" }), say: (t) => strip.push(t) }).getRows(params({ startRow: 0, endRow: 10 }));
  await settle(0);
  assert.equal(strip.at(-1), "no such desk");
  assert.deepEqual(failures, ["fail", "fail"]);
});

test("in Pivot Mode a group of the last level has no rows below it, and the backend is not asked for them", async () => {
  const asked = [];
  const answers = [];
  const source = createDatasource({ query: async (request) => (asked.push(request), { rowData: [{ desk: "Rates" }], rowCount: 1 }), say: () => {} });
  const params = (request) => ({ request, success: (answer) => answers.push(answer), fail: () => answers.push("fail") });
  const pivot = { startRow: 0, endRow: 100, pivotMode: true, rowGroupCols: [{ field: "desk" }], pivotCols: [{ field: "region" }], valueCols: [{ field: "notional", aggFunc: "sum" }] };
  source.getRows(params({ ...pivot, groupKeys: ["Rates"] }));
  assert.deepEqual(answers, [{ rowData: [], rowCount: 0 }]);
  assert.equal(asked.length, 0);
  source.getRows(params({ ...pivot, groupKeys: [] }));
  source.getRows(params({ ...pivot, pivotMode: false, groupKeys: ["Rates"] }));
  await settle(0);
  assert.equal(asked.length, 2);
});

test("server-side cell clicks write a linked parameter and incoming group values refresh the rows", async () => {
  let desk = "";
  const host = hostOf({ answer: (request) => {
    const matching = desk ? rows.filter((row) => row.desk === desk) : rows;
    return { rowData: matching.slice(request.startRow, request.endRow), rowCount: matching.length };
  } });
  const model = makeModel({
    data: { columnDefs: [{ headerName: "Trade", children: columnDefs }] },
    params: { desk },
    definition: {
      columnsDefs: [{ field: "id", renderFn: "cellOnClick", renderFnParams: { actionType: "groupBy", groupBy: { paramName: "desk", valueField: "desk" } } }],
    },
  });
  model.save_changes = () => { desk = model.get("params").desk; };
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host.experimental });
  try {
    await settle(300);
    const api = await liveApi(el);
    assert.equal(api.getColumn("desk").getColDef().filter, "agTextColumnFilter");
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T0");
    const cell = el.querySelector('.ag-center-cols-container .ag-row[row-index="1"] [col-id="id"]');
    assert.ok(cell);
    cell.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle(300);
    assert.equal(model.get("params").desk, "Rates");
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T1");

    desk = "FX";
    model.push("params", { desk });
    await settle(300);
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T0");
  } finally {
    abort.abort();
    await settle(50);
  }
});

test("a widget without core:data:query says why its rows do not load", async () => {
  const host = hostOf({ refuse: refusal("not_granted", "core:data:query needs the permission core:data:query") });
  const model = makeModel({ data: { columnDefs } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host.experimental });
  await settle(300);
  assert.match(el.querySelector(".ag-strip").textContent, /needs the permission core:data:query/);
  abort.abort();
  await settle(50);
});

test("a backend that answers rows only: columns from its rows, its first answer as the first block, pivotFields", async () => {
  const { startColumnsOf, isFirstBlock } = await import("../src/ssrm.js");
  assert.deepEqual(startColumnsOf({ rowData: [{ trade_id: 1, qty: 2 }], rowCount: 9 }), [{ field: "trade_id", headerName: "Trade Id" }, { field: "qty", headerName: "Qty" }]);
  assert.equal(startColumnsOf({ rowData: [] }), null);
  assert.equal(isFirstBlock({ startRow: 0, endRow: 100, rowGroupCols: [], groupKeys: [], sortModel: [], filterModel: {} }), true);
  assert.equal(isFirstBlock({ startRow: 0, sortModel: [{ colId: "a", sort: "asc" }] }), false);
  assert.deepEqual(answerOf({ rowData: [], pivotFields: ["a|b"] }).success.pivotResultFields, ["a|b"]);

  const rowsOnly = (request) => ({ rowData: rows.slice(request.startRow, request.endRow), rowCount: rows.length });
  const host = hostOf({ answer: rowsOnly });
  const model = makeModel({ data: { rowData: rows.slice(0, 100), rowCount: rows.length }, config: { pageSize: "50" } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host.experimental });
  try {
    await settle(300);
    const api = await liveApi(el);
    assert.deepEqual(api.getColumns().map((c) => c.getColId()), ["id", "desk", "qty"]);
    assert.equal(api.getGridOption("cacheBlockSize"), 50, "the card's page size");
    assert.equal(host.requests.length, 0, "the first block came from the answer the host already had");
    assert.equal(api.getDisplayedRowAtIndex(0)?.data?.id, "T0");
  } finally {
    abort.abort();
    await settle(50);
  }
});

test("the AI agent gets the rows the server-side grid has loaded", async () => {
  const rowsOnly = (request) => ({ rowData: rows.slice(request.startRow, request.endRow), rowCount: rows.length });
  const host = hostOf({ answer: rowsOnly });
  const model = makeModel({ data: { rowData: rows.slice(0, 100), rowCount: rows.length } });
  const { el, abort } = mount();
  const exposed = plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host.experimental });
  try {
    await settle(300);
    const ctx = exposed.copilotContext();
    assert.ok(ctx.rowsLoaded >= 100, `${ctx.rowsLoaded} rows loaded`);
    assert.deepEqual(ctx.rows[0], { id: "T0", desk: "FX", qty: 0 });
    assert.equal(ctx.columnHeaders.desk, "Desk");
  } finally {
    abort.abort();
    await settle(50);
  }
});

test("the server-side chart view charts the current page, follows the page, and exports and AI items work on loaded rows", async () => {
  const rowsOnly = (request) => ({ rowData: rows.slice(request.startRow, request.endRow), rowCount: rows.length });
  const host = hostOf({ answer: rowsOnly });
  const model = makeModel({ data: { rowData: rows.slice(0, 50), rowCount: rows.length }, definition: { pageSize: 50, wsRowIdColumns: ["desk", "id"], chartView: { enabled: true, chartType: "groupedColumn", cellRangeCols: { groupedColumn: ["id", "qty"] } } } });
  const { el, abort } = mount();
  const exposed = plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host.experimental });
  try {
    await settle(500);
    const api = await liveApi(el);
    assert.equal(api.getDisplayedRowAtIndex(0).id, "FX-T0", "ids from several columns");
    let [chart] = api.getChartModels();
    assert.ok(chart, "the chart view draws");
    assert.deepEqual([chart.cellRange.rowStartIndex, chart.cellRange.rowEndIndex], [0, 49]);
    api.paginationGoToNextPage();
    await settle(600);
    [chart] = api.getChartModels();
    assert.deepEqual([chart.cellRange.rowStartIndex, chart.cellRange.rowEndIndex], [50, 99], "the chart follows the page");
    assert.equal(model.get("config").chart, true, "the Chart toggle shows as on");
    model.push("config", { ...model.get("config"), chart: false });
    await settle(100);
    assert.equal(el.querySelector(".ag-table-chart-chart").style.visibility, "hidden", "the Chart toggle shows the table again");

    assert.deepEqual(exposed.exportOptions().map((o) => o.id), ["csv", "xlsx"]);
    assert.ok(exposed.exportData("xlsx"), "an Excel file of the loaded rows");
    const { contextMenuItems } = await import("../src/grid.js");
    api.addCellRange({ rowStartIndex: 50, rowEndIndex: 51, columns: ["id", "qty"] });
    const names = contextMenuItems({ api, context: api.getGridOption("context"), defaultItems: [] }).map((i) => i.name ?? i);
    assert.deepEqual(names, ["separator", "Ask the AI agent about these cells", "Copy loaded rows"]);
  } finally {
    abort.abort();
    await settle(50);
  }
});
