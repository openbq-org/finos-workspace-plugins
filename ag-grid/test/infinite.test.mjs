import assert from "node:assert/strict";
import { test } from "node:test";

import { liveApi, makeModel, mount, settle } from "./dom.mjs";
import plugin, { blockOf, capabilitiesOf, optionsFor, queriesOf, requestPatch } from "../src/infinite.js";

const request = { startRow: 100, endRow: 150, sortModel: [{ colId: "price", sort: "desc" }], filterModel: { desk: { filterType: "text", type: "equals", filter: "FX" } } };
const trades = Array.from({ length: 120 }, (_, i) => ({ id: `T${i}`, desk: i % 2 ? "FX" : "Rates", price: i }));

test("a block request fills whichever block params the widget declares, under its own names", () => {
  const declared = (...names) => new Set(names);
  assert.deepEqual(requestPatch(request, { declared: declared("offset", "limit", "sort", "order") }), { offset: 100, limit: 50, sort: "price", order: "desc" });
  assert.deepEqual(requestPatch(request, { declared: declared("startRow", "endRow") }), { startRow: 100, endRow: 150 });
  assert.deepEqual(requestPatch(request, { declared: declared("skip", "top"), definition: { requestParams: { offset: "skip", limit: "top" } } }), { skip: 100, top: 50 });
  assert.deepEqual(JSON.parse(requestPatch(request, { declared: declared("filterModel") }).filterModel), request.filterModel);
  assert.deepEqual(requestPatch(request, { declared: declared("unrelated", "page", "pageSize") }), {});
});

test("a widget that declares no block param queries its endpoint with the request in the body", () => {
  assert.equal(queriesOf(new Set()), true);
  assert.equal(queriesOf(new Set(["region"])), true);
  assert.equal(queriesOf(new Set(["offset", "limit"])), false);
  assert.equal(queriesOf(new Set(["skip"]), { requestParams: { offset: "skip" } }), false);
});

test("answers in the common shapes become a block and its last row", () => {
  const rows = [{ a: 1 }, { a: 2 }];
  const at = { startRow: 0, endRow: 2 };
  assert.deepEqual(blockOf({ rowData: rows, rowCount: 10 }, at), { rows, lastRow: 10 });
  assert.equal(blockOf({ rowData: rows, lastRow: 7 }, at).lastRow, 7);
  assert.equal(blockOf({ items: rows, total: 9 }, at).lastRow, 9);
  assert.equal(blockOf({ results: rows, count: 4, next: "?after=T000049" }, at).lastRow, 4);
  assert.equal(blockOf({ results: rows, next: null }, at).lastRow, 2);
  assert.equal(blockOf({ value: rows, "@odata.count": 30 }, at).lastRow, 30);
  assert.equal(blockOf({ data: rows, hasMore: false }, { startRow: 40, endRow: 42 }).lastRow, 42);
  assert.equal(blockOf(rows, at).lastRow, -1);
  assert.equal(blockOf([{ a: 1 }], { startRow: 50, endRow: 52 }).lastRow, 51);
  assert.deepEqual(blockOf({ columns: ["a"], index: [0, 1], data: [[1], [2]] }, at).rows, rows);
  assert.deepEqual(blockOf({ a: [1, 2] }, at).rows, rows);
  assert.deepEqual(blockOf({ payload: { list: rows, meta: { n: 5 } } }, at, { rowsKey: "payload.list", totalKey: "payload.meta.n" }), { rows, lastRow: 5 });
  assert.equal(blockOf({ error: "nope" }, at).error, "nope");
  assert.match(blockOf({ nothing: true }, at).error, /no rows/);
  assert.equal(blockOf({ rowData: [{ a: 1 }, { a: 2 }, { a: 3 }] }, at).rows.length, 2);
});

test("the infinite grid keeps grouping and pivot off and asks for one block at a time", () => {
  const options = optionsFor({ model: makeModel({}), definition: { blockSize: 40 }, columnDefs: [], datasource: {} });
  assert.equal(options.rowModelType, "infinite");
  assert.equal(options.cacheBlockSize, 40);
  assert.equal(options.maxConcurrentDatasourceRequests, 1);
  assert.equal(options.rowGroupPanelShow, "never");
  assert.equal(options.defaultColDef.enableRowGroup, false);
  assert.equal(options.defaultColDef.enablePivot, false);
});

test("an infinite grid offers filters and sorting only when its endpoint is told them", () => {
  const can = (names, definition) => capabilitiesOf(new Set(names), definition);
  assert.deepEqual(can([]), { filters: true, sorting: true });
  assert.deepEqual(can(["offset", "limit", "sort", "order", "filterModel"]), { filters: true, sorting: true });
  assert.deepEqual(can(["offset", "limit", "sort", "order"]), { filters: false, sorting: true });
  assert.deepEqual(can(["skip", "top"], { requestParams: { offset: "skip", limit: "top" } }), { filters: false, sorting: false });
  assert.deepEqual(can(["where"], { requestParams: { filterModel: "where" } }), { filters: true, sorting: false });

  const columnDefs = [{ field: "traded", filter: "agDateColumnFilter" }, { headerName: "Deal", children: [{ field: "price", filter: "agNumberColumnFilter", sort: "asc" }] }];
  const blind = optionsFor({ model: makeModel({ params: { skip: 0, top: 50 } }), definition: { requestParams: { offset: "skip", limit: "top" } }, columnDefs, datasource: {} });
  assert.equal(blind.defaultColDef.filter, false);
  assert.equal(blind.defaultColDef.sortable, false);
  assert.equal(blind.columnDefs[0].filter, false);
  assert.equal(blind.columnDefs[1].children[0].filter, false);
  assert.equal(blind.columnDefs[1].children[0].sort, null);
  assert.deepEqual(blind.sideBar.toolPanels.map((p) => p.id ?? p), ["columns"]);

  const told = optionsFor({ model: makeModel({ params: { offset: 0, limit: 50, filterModel: "" } }), definition: {}, columnDefs, datasource: {} });
  assert.equal(told.columnDefs[0].filter, "agDateColumnFilter");
  assert.deepEqual(told.sideBar.toolPanels.map((p) => p.id ?? p), ["columns", "filters-new"]);
});

function restHost(values) {
  const model = makeModel({ params: { offset: 0, limit: 50, sort: "", order: "" }, ...values });
  const answer = (params) => {
    const matching = params.desk ? trades.filter((row) => row.desk === params.desk) : trades;
    const sorted = params.sort ? [...matching].sort((a, b) => (params.order === "desc" ? b[params.sort] - a[params.sort] : a[params.sort] - b[params.sort])) : matching;
    return { items: sorted.slice(Number(params.offset), Number(params.offset) + Number(params.limit)), total: matching.length };
  };
  model.values.data = answer(model.values.params);
  model.requests = [];
  model.answer = (params) => {
    setTimeout(() => {
      model.push("data", undefined);
      setTimeout(() => model.push("data", answer(params)), 5);
    }, 5);
  };
  const set = model.set.bind(model);
  model.set = (key, value) => {
    set(key, value);
    if (key !== "params") return;
    model.requests.push(value);
    model.answer(value);
  };
  return model;
}

test("an offset and limit backend fills the grid, its first block from the answer the host already has", async () => {
  const model = restHost({ definition: { blockSize: 50 } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal });
  try {
    await settle(300);
    const api = await liveApi(el);
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T0");
    assert.equal(model.requests.length, 0);
    api.ensureIndexVisible(110);
    await settle(400);
    assert.ok(model.requests.some((params) => Number(params.offset) === 100));
    assert.equal(api.getDisplayedRowCount(), trades.length);
    api.applyColumnState({ state: [{ colId: "price", sort: "desc" }] });
    await settle(400);
    assert.deepEqual([model.requests.at(-1).sort, model.requests.at(-1).order], ["price", "desc"]);
    assert.equal(api.getDisplayedRowAtIndex(0).data.price, 119);
  } finally {
    abort.abort();
  }
});

test("a POST widget with no block param gets each block with core:data:query", async () => {
  const requests = [];
  const experimental = {
    async invoke(name, message) {
      if (name !== "core:data:query") return [{}, []];
      requests.push(message.body);
      const { startRow, endRow, sortModel } = message.body;
      const sorted = sortModel?.[0] ? [...trades].sort((a, b) => (sortModel[0].sort === "desc" ? b.price - a.price : a.price - b.price)) : trades;
      return [{ rowData: sorted.slice(startRow, endRow), rowCount: trades.length }, []];
    },
  };
  const model = makeModel({ data: { rowData: trades.slice(0, 50), rowCount: trades.length }, params: {}, definition: { blockSize: 50 } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    await settle(300);
    const api = await liveApi(el);
    assert.deepEqual(requests[0], { startRow: 0, endRow: 50, sortModel: [], filterModel: {} });
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T0");
    api.applyColumnState({ state: [{ colId: "price", sort: "desc" }] });
    await settle(400);
    assert.deepEqual(requests.at(-1).sortModel, [{ colId: "price", sort: "desc" }]);
    assert.equal(api.getDisplayedRowAtIndex(0).data.price, 119);
    assert.deepEqual(model.writes.filter(([key]) => key === "params"), []);
  } finally {
    abort.abort();
    await settle(50);
  }
});

test("infinite cell clicks write a linked parameter and requery the current block when the group changes", async () => {
  const model = restHost({
    params: { offset: 0, limit: 50, desk: "" },
    definition: {
      blockSize: 50,
      columnsDefs: [{ field: "id", renderFn: "cellOnClick", renderFnParams: { actionType: "groupBy", groupBy: { paramName: "desk", valueField: "desk" } } }],
    },
  });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal });
  try {
    await settle(300);
    const api = await liveApi(el);
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T0");
    const cell = el.querySelector('.ag-center-cols-container .ag-row[row-index="1"] [col-id="id"]');
    assert.ok(cell);
    cell.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle(300);
    assert.equal(model.get("params").desk, "FX");
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T1");

    const params = { ...model.get("params"), desk: "Rates" };
    const matching = trades.filter((row) => row.desk === params.desk);
    model.values.params = params;
    model.push("data", { items: matching.slice(0, 50), total: matching.length });
    model.emit("change:params");
    await settle(300);
    assert.equal(api.getDisplayedRowAtIndex(0).data.id, "T0");
  } finally {
    abort.abort();
    await settle(50);
  }
});

test("a widget with no block param whose endpoint takes no body says why", async () => {
  const experimental = {
    async invoke(name) {
      if (name !== "core:data:query") return [{}, []];
      throw Object.assign(new Error("the widget's endpoint takes no body, because its method is not POST"), { name: "unavailable" });
    },
  };
  const model = makeModel({ data: trades.slice(0, 10), params: {} });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  await settle(200);
  assert.match(el.querySelector(".ag-strip").textContent, /method is not POST/);
  abort.abort();
  await settle(50);
});

test("the infinite grid exports its loaded rows as Excel, has the AI items, ids from several columns, and charts a selection", async () => {
  const { experimental, notifications } = await import("./dom.mjs");
  const rows = [...Array(120)].map((_, i) => ({ desk: i % 2 ? "FX" : "Rates", id: `T${i}`, qty: i }));
  const model = makeModel({ data: rows.slice(0, 100), params: { offset: 0, limit: 100 }, definition: { blockSize: 100, wsRowIdColumns: ["desk", "id"] } });
  const { el, abort } = mount();
  const exposed = plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    await settle(300);
    const api = await liveApi(el);
    assert.equal(api.getDisplayedRowAtIndex(0).id, "Rates-T0");
    assert.deepEqual(exposed.exportOptions().map((o) => o.id), ["csv", "xlsx"]);
    assert.ok(exposed.exportData("xlsx"));
    api.addCellRange({ rowStartIndex: 0, rowEndIndex: 9, columns: ["id", "qty"] });
    const { contextMenuItems } = await import("../src/grid.js");
    const items = contextMenuItems({ api, context: api.getGridOption("context"), defaultItems: ["chartRange"] });
    assert.deepEqual(items.map((i) => i.name ?? i), ["Chart", "separator", "Ask the AI agent about these cells", "Copy loaded rows"]);
    notifications.length = 0;
    items[3].action();
    await settle(50);
    assert.match(notifications.find(([n]) => n === "core:clipboard:write")[1].text, /^Desk\tId\tQty\nRates\tT0\t0\n/);
    const container = document.createElement("div");
    el.appendChild(container);
    api.createRangeChart({ chartType: "groupedColumn", cellRange: { rowStartIndex: 0, rowEndIndex: 9, columns: ["id", "qty"] }, chartContainer: container });
    await settle(200);
    assert.equal(api.getChartModels().length, 1, "a range chart of loaded rows works on the infinite grid");
  } finally {
    abort.abort();
    await settle(50);
  }
});
