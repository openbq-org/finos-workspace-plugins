import assert from "node:assert/strict";
import { test } from "node:test";

import { experimental, liveApi, makeModel, mount, notifications, settle } from "./dom.mjs";
import plugin, { cellChanges, chartFilename, chartToDownload, dataUrlBytes, normalizeData, PAGINATE_ABOVE } from "../src/table.js";

const columnDefs = [
  { field: "id", headerName: "ID" },
  { field: "name", headerName: "Name" },
  { field: "sales", headerName: "Sales", type: "numericColumn" },
];
const rows = [
  { id: 1, name: "Alice", sales: 1234567.5 },
  { id: 2, name: "Bob", sales: 250 },
  { id: 3, name: "Carol", sales: 175 },
];

async function render(values, host = experimental) {
  const model = makeModel(values);
  const { el, abort } = mount();
  const exposed = plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental: host });
  await settle();
  return { model, el, abort, exposed };
}

test("normalizeData takes rows, a grid object, a table configuration and a transaction", () => {
  const grid = normalizeData({ columnDefs, rowData: rows, gridOptions: { pagination: true } });
  assert.equal(grid.rowData.length, 3);
  assert.equal(grid.columnDefs[2].type, "numericColumn");
  assert.equal(grid.gridOptions.pagination, true);
  const configured = normalizeData([{ name: "Ethereum", tvl: 45e9 }], { showAll: false, columnsDefs: [{ field: "tvl", formatterFn: "int" }] });
  assert.deepEqual(configured.columnDefs.map((c) => c.field), ["tvl"]);
  assert.equal(configured.columnDefs[0].valueFormatter({ value: 45e9, context: { locale: "en-US" } }), "45,000,000,000");
  const transposed = normalizeData([{ name: "A", x: 1 }, { name: "B", x: 2 }], { transpose: true });
  assert.equal(transposed.transposed, true);
  assert.deepEqual(transposed.columnDefs.map((c) => c.headerName), ["Name", "A", "B"]);
  assert.deepEqual(normalizeData({ transaction: { update: [{ id: 1 }] } }).transaction, { update: [{ id: 1 }] });
  assert.deepEqual(normalizeData(undefined).rowData, []);
});

test("cellChanges finds up and down moves by row id", () => {
  const changes = cellChanges([{ id: "a", p: 10 }, { id: "b", p: 5 }], [{ id: "a", p: 11 }, { id: "b", p: 4 }], [{ field: "p", compareField: "p" }]);
  assert.equal(changes.get("a|p"), "up");
  assert.equal(changes.get("b|p"), "down");
});

test("the transposed table updates headers and cells when the endpoint returns the same shape", async () => {
  const definition = { transpose: true, columnsDefs: [{ field: "symbol" }, { field: "company" }] };
  const { model, el, abort } = await render({
    data: [{ symbol: "AAPL", company: "Apple" }, { symbol: "NVDA", company: "Nvidia" }],
    definition,
  });
  try {
    const api = await liveApi(el);
    assert.equal(api.getColumn("__r0").getColDef().headerName, "AAPL");
    assert.match(el.querySelector(".ag-center-cols-container").textContent, /Apple/);
    api.applyColumnState({ state: [{ colId: "__field" }, { colId: "__r1" }, { colId: "__r0" }], applyOrder: true });
    model.push("data", [{ symbol: "MSFT", company: "Microsoft" }, { symbol: "NVDA", company: "Nvidia" }]);
    await settle();
    assert.equal(api.getColumn("__r0").getColDef().headerName, "MSFT");
    assert.match(el.querySelector(".ag-center-cols-container").textContent, /Microsoft/);
    assert.deepEqual(api.getColumnState().map(({ colId }) => colId), ["__field", "__r1", "__r0"]);
  } finally {
    abort.abort();
  }
});

test("the table renders with row groups, pivot and the side bar, exports raw values and tells the Copilot", async () => {
  const { model, el, abort, exposed } = await render({ data: { columnDefs, rowData: rows } });
  assert.ok(el.querySelector(".ag-root-wrapper"));
  assert.ok(el.querySelector(".ag-side-bar"));
  assert.ok([...el.querySelectorAll(".ag-column-drop")].some((zone) => zone.closest(".ag-hidden") === null), "the row group drop zone shows");

  const csv = exposed.exportData("csv");
  assert.match(csv, /"1234567\.5"/);
  assert.doesNotMatch(csv, /1,234,567/);
  assert.equal(exposed.exportData("pdf"), null);

  const ctx = exposed.copilotContext();
  assert.equal(ctx.rowCount, 3);
  assert.deepEqual(ctx.columns, ["id", "name", "sales"]);
  assert.equal(ctx.rows.length, 3);
  assert.deepEqual(ctx.grouping, { rowGroups: [], pivots: [], values: [], pivotMode: false });
  assert.equal(model.get("state").rowCount, 3);
  abort.abort();
  assert.equal(model.listenerCount("change:data"), 0);
});

test("data that arrives after the first render keeps row ids, pages above 100 rows and flashes changes", async () => {
  const definition = { wsRowIdColumn: "symbol", columnsDefs: [{ field: "symbol" }, { field: "price", renderFn: "showCellChange" }] };
  const { model, el, abort, exposed } = await render({ data: undefined, definition });
  assert.equal(exposed.copilotContext().rowCount, 0);

  const many = Array.from({ length: PAGINATE_ABOVE + 20 }, (_, i) => ({ symbol: `S${i}`, price: i }));
  model.push("data", many);
  await settle();
  assert.equal(exposed.copilotContext().rowCount, many.length);
  assert.ok(el.querySelector(".ag-paging-panel:not(.ag-hidden)"), "the pager shows");
  assert.ok(el.querySelector('.ag-row[row-id="S0"]'));

  model.push("data", many.map((r) => (r.symbol === "S1" ? { ...r, price: 0 } : r)));
  await settle(50);
  assert.ok(el.querySelector('.ag-row[row-id="S1"] .ag-cell[col-id="price"]').classList.contains("ag-table-chart-cell-down"));
  abort.abort();
});

test("grid events send the grid state with core:data:query, and the answer changes the rows", async () => {
  const textColumns = columnDefs.map((def) => (def.field === "name" ? { ...def, filter: "agTextColumnFilter" } : def));
  const book = [...rows.map((row) => (row.id === 2 ? { ...row, sales: 999 } : row)), { id: 4, name: "Dee", sales: 1 }];
  const sent = [];
  const host = {
    async invoke(name, message) {
      if (name !== "core:data:query") return experimental.invoke(name, message);
      sent.push(message.body);
      return [sent.length === 1 ? { transaction: { update: [{ id: 2, name: "Bob", sales: 999 }], add: [{ id: 4, name: "Dee", sales: 1 }] } } : { columnDefs: textColumns, rowData: book }, []];
    },
  };
  const { model, abort, exposed } = await render({ data: { columnDefs: textColumns, rowData: rows }, definition: { gridEvents: ["filterChanged", "cellClicked"] } }, host);
  const filterInput = { name: { filterType: "text", type: "contains", filter: "o" } };
  const gridApi = await liveApi();
  gridApi.setFilterModel(filterInput);
  await settle(50);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].event.type, "filterChanged");
  assert.deepEqual(sent[0].filterModel, filterInput);
  assert.equal(sent[0].selectedRowCount, 0);
  assert.equal("seq" in sent[0], false);
  assert.deepEqual(model.writes.filter(([key]) => key === "params"), []);

  gridApi.setFilterModel(null);
  await settle(50);
  assert.equal(sent.length, 2);
  assert.equal(exposed.copilotContext().stats.sales.max, 1234567.5);
  assert.equal(exposed.copilotContext().rowCount, 4);
  model.push("definition", { gridEvents: ["filterChanged", "cellClicked"], enableCharts: false });
  await settle(50);
  assert.equal(exposed.copilotContext().rowCount, 4, "a change of settings keeps the backend's last answer");
  abort.abort();
});

test("grid events on a widget whose endpoint is not POST stop after the first refusal, with one notice", async () => {
  const textColumns = columnDefs.map((def) => (def.field === "name" ? { ...def, filter: "agTextColumnFilter" } : def));
  const sent = [];
  const notices = [];
  const host = {
    async invoke(name, message) {
      if (name === "core:ui:notify") notices.push(message.text);
      if (name !== "core:data:query") return [{}, []];
      sent.push(message.body);
      throw Object.assign(new Error("the widget's endpoint takes no body, because its method is not POST"), { name: "unavailable" });
    },
  };
  const { el, abort } = await render({ data: { columnDefs: textColumns, rowData: rows }, definition: { gridEvents: ["filterChanged"] } }, host);
  try {
    const api = await liveApi(el);
    api.setFilterModel({ name: { filterType: "text", type: "contains", filter: "o" } });
    await settle(50);
    api.setFilterModel(null);
    api.setFilterModel({ name: { filterType: "text", type: "contains", filter: "B" } });
    await settle(50);
    assert.equal(sent.length, 1);
    assert.deepEqual(notices, ["Grid events are off for this card: the widget's endpoint takes no body, because its method is not POST."]);
    assert.equal(api.getDisplayedRowCount(), 1);
  } finally {
    abort.abort();
  }
});

test("grid events preserve existing rows on an empty acknowledgment and ignore a reply after abort", async () => {
  const textColumns = columnDefs.map((def) => (def.field === "name" ? { ...def, filter: "agTextColumnFilter" } : def));
  const pending = [];
  const notices = [];
  const host = {
    async invoke(name, message) {
      if (name === "core:ui:notify") notices.push(message);
      if (name !== "core:data:query") return [{}, []];
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
  };
  const { el, abort } = await render({ data: { columnDefs: textColumns, rowData: rows }, definition: { gridEvents: ["filterChanged"] } }, host);
  try {
    const api = await liveApi(el);
    api.setFilterModel({ name: { filterType: "text", type: "contains", filter: "o" } });
    await settle(50);
    assert.equal(pending.length, 1);
    pending[0].resolve([{}, []]);
    await settle(50);
    assert.deepEqual(api.getGridOption("rowData"), rows);
    assert.equal(api.getDisplayedRowCount(), 2);

    api.setFilterModel(null);
    await settle(50);
    assert.equal(pending.length, 2);
    abort.abort();
    pending[1].reject(new Error("Late event reply"));
    await settle(50);
    assert.deepEqual(notices, []);
  } finally {
    abort.abort();
  }
});

test("a chart view opened before its data arrives draws the chart once the rows come", async () => {
  const definition = {
    enableCharts: true,
    showAll: false,
    chartView: { enabled: true, chartType: "column" },
    columnsDefs: [{ field: "name", chartDataType: "category" }, { field: "tvl", chartDataType: "series" }],
  };
  const { model, el, abort } = await render({ data: undefined, definition });
  try {
    const chartEl = el.querySelector(".ag-table-chart-chart");
    assert.equal(chartEl.children.length, 0);
    model.push("data", [{ name: "Ethereum", tvl: 45e9 }, { name: "Bitcoin", tvl: 35e9 }]);
    await settle(150);
    assert.ok(chartEl.children.length > 0, "the chart is drawn");
    assert.equal(model.get("state").chartView.open, true);
    assert.equal(model.get("config").chart, true, "the card's Chart toggle shows as on");
  } finally {
    abort.abort();
    await settle(100);
  }
});

test("the download button saves the chart that shows, else the chart opened last", () => {
  assert.equal(chartToDownload(["view", "popup"], { chartId: "view", isOpen: true }), "view");
  assert.equal(chartToDownload(["view", "popup"], { chartId: "view", isOpen: false }), "popup");
  assert.equal(chartToDownload(["view"], { chartId: "view", isOpen: false }), "view");
  assert.equal(chartToDownload(["a", "b"], null), "b");
  assert.equal(chartToDownload([], { chartId: "gone", isOpen: true }), null);
  assert.deepEqual([...dataUrlBytes("data:image/png;base64,AAEC")], [0, 1, 2]);
  assert.equal(dataUrlBytes("data:image/png,raw"), null);
  assert.equal(chartFilename("", new Date("2026-11-05T10:00:00Z")), "chart 2026-11-05.png");
});

test("the download button saves the chart view as a PNG, and asks for a chart when there is none", async () => {
  const definition = {
    enableCharts: true,
    showAll: false,
    chartView: { enabled: true, chartType: "column" },
    columnsDefs: [{ field: "name", chartDataType: "category" }, { field: "tvl", chartDataType: "series" }],
  };
  const { model, el, abort } = await render({ data: [{ name: "Ethereum", tvl: 45e9 }, { name: "Bitcoin", tvl: 35e9 }], definition });
  const saved = [];
  const invoke = experimental.invoke;
  experimental.invoke = async (name, message, options) => {
    if (name === "core:download:save") saved.push([message, options]);
    return invoke(name, message);
  };
  try {
    await settle(150);
    const api = await liveApi(el);
    assert.equal(api.getGridOption("allowContextMenuWithControlKey"), true, "Control-click opens the menu on a Mac");
    const [chartId] = api.getChartModels().map((m) => m.chartId);
    assert.ok(chartId, "the chart view is drawn");
    api.getChartImageDataURL = (params) => (params.chartId === chartId && params.fileFormat === "image/png" ? "data:image/png;base64,iVBORw0K" : undefined);
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "download-chart" });
    await settle();
    assert.equal(saved.length, 1);
    assert.equal(saved[0][0].mime, "image/png");
    assert.match(saved[0][0].filename, /^chart \d{4}-\d{2}-\d{2}\.png$/);
    assert.deepEqual([...saved[0][1].buffers[0].slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

    api.getChartModels = () => [];
    notifications.length = 0;
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "download-chart" });
    await settle();
    assert.equal(saved.length, 1);
    assert.deepEqual(notifications.at(-1), ["core:ui:notify", { level: "info", text: "Open the chart first, then download it." }]);
  } finally {
    experimental.invoke = invoke;
    abort.abort();
    await settle(100);
  }
  assert.equal(model.listenerCount("msg:custom"), 0);
});

test("a backend's calculated column and cell formulas show in the grid, and sort and export as values", async () => {
  const data = {
    columnDefs: [{ field: "id" }, { field: "quantity" }, { field: "price" }, { field: "notional", calculatedExpression: "[quantity] * [price]" }, { field: "check" }],
    rowData: [{ id: "a", quantity: 10, price: 2, check: "=[quantity] > 5" }, { id: "b", quantity: 1, price: 50, check: "=[quantity] > 5" }],
    gridOptions: { enableCellExpressions: true },
  };
  const { el, abort, exposed } = await render({ data });
  try {
    const api = await liveApi(el);
    assert.equal(api.getGridOption("enableCellExpressions"), false);
    assert.equal(api.getCellValue({ rowNode: api.getRowNode("a"), colKey: "notional" }), 20);
    assert.equal(api.getCellValue({ rowNode: api.getRowNode("b"), colKey: "check" }), false);
    api.applyColumnState({ state: [{ colId: "notional", sort: "desc" }] });
    assert.equal(api.getDisplayedRowAtIndex(0).id, "b");
    assert.match(exposed.exportData("csv"), /"b","1","50","50","false"/);
  } finally {
    abort.abort();
  }
});

test("the grid's filter, sort, row groups and the chart survive a reload, even when the data comes late", async () => {
  const definition = {
    enableCharts: true,
    chartView: { enabled: true, chartType: "column" },
    columnsDefs: [{ field: "name", chartDataType: "category" }, { field: "desk" }, { field: "tvl", chartDataType: "series" }],
  };
  const data = [{ name: "Ethereum", desk: "A", tvl: 45e9 }, { name: "Bitcoin", desk: "B", tvl: 35e9 }, { name: "Solana", desk: "A", tvl: 8e9 }];
  const first = await render({ data, definition });
  let saved;
  try {
    const api = await liveApi(first.el);
    api.setFilterModel({ tvl: { filterType: "number", type: "greaterThan", filter: 1e9 } });
    api.applyColumnState({ state: [{ colId: "tvl", sort: "desc" }, { colId: "desk", rowGroup: true }] });
    await settle(500);
    saved = first.model.get("state");
    assert.ok(saved.grid?.filter?.filterModel?.tvl, "the filter is saved");
    assert.deepEqual(saved.grid.rowGroup?.groupColIds, ["desk"]);
    assert.ok(saved.chartView?.open === true && saved.chartView.model, "the chart is saved");
  } finally {
    first.abort.abort();
    await settle(100);
  }

  const again = await render({ data: undefined, definition, state: saved });
  try {
    await settle(400);
    assert.ok(again.model.get("state").chartView.model, "the saved chart is kept while the rows are missing");
    again.model.push("data", data);
    await settle(400);
    const api = await liveApi(again.el);
    assert.deepEqual(Object.keys(api.getFilterModel()), ["tvl"]);
    assert.deepEqual(api.getColumnState().filter((c) => c.rowGroup).map((c) => c.colId), ["desk"]);
    assert.equal(api.getColumnState().find((c) => c.colId === "tvl").sort, "desc");
    assert.ok(again.el.querySelector(".ag-table-chart-chart").children.length > 0, "the chart is drawn again");
    assert.ok(again.model.get("state").chartView.model, "the chart model is still saved");
  } finally {
    again.abort.abort();
    await settle(100);
  }
});

test("the theme follows the site's mode and colours, and the card's base theme", async () => {
  const { model, abort } = await render({ data: rows, theme: { mode: "light", tokens: { card: "#fafafa" } } });
  assert.equal(document.body.dataset.mode, "light");
  assert.equal(document.body.style.getPropertyValue("--ws-background"), "#fafafa");
  model.push("theme", { mode: "dark", tokens: { card: "#0a0a0a" } });
  assert.equal(document.body.dataset.mode, "dark");
  assert.equal(document.body.style.getPropertyValue("--ws-background"), "#0a0a0a");
  model.push("config", { theme: "alpine" });
  abort.abort();
});

test("the card's menu clears the filters and sort, and autosizes the columns", async () => {
  const { model, el, abort } = await render({ data: { columnDefs, rowData: rows } });
  try {
    const api = await liveApi(el);
    api.setFilterModel({ name: { filterType: "set", values: ["Bob", "Carol"] } });
    api.applyColumnState({ state: [{ colId: "sales", sort: "desc" }] });
    await settle();
    assert.equal(api.getDisplayedRowCount(), 2);
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "clear-filters" });
    await settle();
    assert.deepEqual(api.getFilterModel(), {});
    assert.ok(api.getColumnState().every((column) => !column.sort));
    assert.equal(api.getDisplayedRowCount(), 3);

    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "autosize" });
    await settle();
  } finally {
    abort.abort();
  }
  assert.equal(model.listenerCount("msg:custom"), 0);
  assert.equal(model.listenerCount("change:config"), 0);
});

test("the Filters tool panel is AG Grid 34's, and AG Grid's own Advanced Filter replaces it when the backend turns it on", async () => {
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  const plain = await render({ data: { columnDefs, rowData: rows } });
  try {
    const api = await liveApi(plain.el);
    assert.deepEqual(api.getGridOption("sideBar").toolPanels.map((p) => p.id ?? p), ["columns", "filters-new", "formulas"]);
    assert.equal(api.getGridOption("enableFilterHandlers"), true);
    assert.notEqual(api.getGridOption("enableAdvancedFilter"), true);
  } finally {
    plain.abort.abort();
    await settle(50);
  }
  const advanced = { filterType: "join", type: "OR", conditions: [
    { filterType: "text", colId: "name", type: "equals", filter: "Bob" },
    { filterType: "number", colId: "sales", type: "greaterThan", filter: 1000 },
  ] };
  const { model, el, abort } = await render({ data: { columnDefs, rowData: rows, gridOptions: { enableAdvancedFilter: true } } });
  try {
    const api = await liveApi(el);
    assert.equal(api.getGridOption("enableAdvancedFilter"), true);
    assert.deepEqual(api.getGridOption("sideBar").toolPanels.map((p) => p.id ?? p), ["columns", "formulas"]);
    assert.ok(el.querySelector(".ag-advanced-filter"), "AG Grid's expression bar shows above the grid");
    api.setAdvancedFilterModel(advanced);
    await settle();
    assert.deepEqual(api.getRenderedNodes().map((n) => n.id).sort(), ["1", "2"]);
    assert.deepEqual(model.get("state").filterModel, advanced);
    await settle(400);
    assert.deepEqual(model.get("state").grid?.filter?.advancedFilterModel, advanced, "the filter is saved with the card");
  } finally {
    console.warn = warn;
    abort.abort();
  }
  assert.deepEqual(warnings.filter((w) => /AG Grid/.test(w)), []);
  const reopened = await render({ data: { columnDefs, rowData: rows, gridOptions: { enableAdvancedFilter: true } }, state: { grid: { filter: { advancedFilterModel: advanced } } } });
  try {
    const api = await liveApi(reopened.el);
    assert.deepEqual(api.getAdvancedFilterModel(), advanced);
    assert.equal(api.getDisplayedRowCount(), 2);
  } finally {
    reopened.abort.abort();
  }
});

test("the backend's defaultColDef decides the floating filters", async () => {
  const { el, abort } = await render({ data: { columnDefs, rowData: rows, gridOptions: { defaultColDef: { floatingFilter: true } } } });
  try {
    assert.ok(el.querySelector(".ag-floating-filter"));
  } finally {
    abort.abort();
  }
});

test("fields with dots are plain keys, and columnsDefs group and aggregate the rows", async () => {
  const data = [{ desk: "A", "eps.ttm": 1.5, sales: 10 }, { desk: "A", "eps.ttm": 2, sales: 5 }, { desk: "B", "eps.ttm": 3, sales: 7 }];
  const definition = { columnsDefs: [{ field: "desk", rowGroup: true }, { field: "eps.ttm" }, { field: "sales", aggFunc: "sum" }] };
  const { el, abort } = await render({ data, definition });
  try {
    const api = await liveApi(el);
    assert.deepEqual(api.getRowGroupColumns().map((c) => c.getColId()), ["desk"]);
    const groups = [];
    api.forEachNode((node) => { if (node.group) groups.push([node.key, node.aggData?.sales]); });
    assert.deepEqual(groups.sort(), [["A", 15], ["B", 7]]);
    const leaf = [];
    api.forEachNode((node) => { if (!node.group) leaf.push(api.getCellValue({ rowNode: node, colKey: "eps.ttm" })); });
    assert.deepEqual(leaf.sort(), [1.5, 2, 3]);
  } finally {
    abort.abort();
    await settle(100);
  }
});

test("a new card opens with the definition's layout and filters; a saved layout replaces them", async () => {
  const data = [{ name: "A", desk: "X", tvl: 5 }, { name: "B", desk: "Y", tvl: 50 }, { name: "C", desk: "X", tvl: 500 }];
  const definition = {
    columnsDefs: [{ field: "name" }, { field: "desk", rowGroup: true }, { field: "tvl" }],
    columnState: { default: { sort: { sortModel: [{ colId: "tvl", sort: "desc" }] }, columnVisibility: { hiddenColIds: ["name"] } } },
    filterModel: { tvl: { filterType: "number", type: "greaterThan", filter: 10 } },
  };
  const fresh = await render({ data, definition });
  try {
    const api = await liveApi(fresh.el);
    assert.deepEqual(Object.keys(api.getFilterModel()), ["tvl"]);
    const state = api.getColumnState();
    assert.equal(state.find((c) => c.colId === "tvl").sort, "desc");
    assert.equal(state.find((c) => c.colId === "name").hide, true);
    assert.deepEqual(state.filter((c) => c.rowGroup).map((c) => c.colId), ["desk"], "the column's own row group stays");
  } finally {
    fresh.abort.abort();
    await settle(100);
  }

  const saved = { grid: { sort: { sortModel: [{ colId: "tvl", sort: "asc" }] } } };
  const reopened = await render({ data, definition, state: saved });
  try {
    const api = await liveApi(reopened.el);
    assert.deepEqual(api.getFilterModel(), {}, "the card's own layout has no filter");
    assert.equal(api.getColumnState().find((c) => c.colId === "tvl").sort, "asc");
  } finally {
    reopened.abort.abort();
    await settle(100);
  }
});

test("the active filters bar names each filter, removes one, and clears them all; the empty grid says why", async () => {
  const data = [{ name: "A", tvl: 5 }, { name: "B", tvl: 50 }, { name: "C", tvl: 500 }];
  const { model, el, abort } = await render({ data, definition: { columnsDefs: [{ field: "name", headerName: "Name" }, { field: "tvl", headerName: "TVL" }] } });
  try {
    const api = await liveApi(el);
    const bar = el.querySelector(".ag-grid-filter-bar");
    assert.ok(bar.hidden, "no filter, no bar");
    api.setFilterModel({ tvl: { filterType: "number", type: "greaterThan", filter: 10 }, name: { filterType: "text", type: "contains", filter: "b" } });
    await settle();
    assert.equal(bar.hidden, false);
    const texts = [...bar.querySelectorAll(".ag-grid-filter-chip")].map((chip) => chip.textContent);
    assert.ok(texts.some((t) => t.startsWith("TVL > 10")), texts.join(" | "));
    assert.ok(texts.some((t) => t.startsWith("Name contains b")), texts.join(" | "));
    bar.querySelector(".ag-grid-filter-chip-remove").click();
    await settle();
    assert.equal(Object.keys(api.getFilterModel()).length, 1);

    api.setFilterModel({ tvl: { filterType: "number", type: "greaterThan", filter: 1e6 } });
    await settle();
    assert.equal(api.getDisplayedRowCount(), 0);
    assert.match(api.getGridOption("overlayNoRowsTemplate"), /No rows match the filters/);
    api.setFilterModel({ tvl: { filterType: "number", type: "greaterThan", filter: 1e6 }, name: { filterType: "text", type: "contains", filter: "x" } });
    await settle();
    bar.querySelector(".ag-grid-filter-clear").click();
    await settle();
    assert.deepEqual(api.getFilterModel(), {});
    assert.ok(bar.hidden);
    assert.match(api.getGridOption("overlayNoRowsTemplate"), /No rows to show/);

    model.push("config", { filterBar: false });
    api.setFilterModel({ tvl: { filterType: "number", type: "greaterThan", filter: 10 } });
    await settle();
    assert.ok(bar.hidden, "the card turned the bar off");
  } finally {
    abort.abort();
    await settle(100);
  }
});

test("the card's settings set decimals, large numbers, the status bar and pages", async () => {
  const data = Array.from({ length: 150 }, (_, i) => ({ id: i, value: 1234.5678 + i * 1e7 }));
  const { model, el, abort } = await render({ data, definition: { columnsDefs: [{ field: "id" }, { field: "value" }] } });
  try {
    const api = await liveApi(el);
    assert.ok(el.querySelector(".ag-status-bar"));
    assert.equal(api.getGridOption("pagination"), true, "pages above 100 rows");
    const cellText = (row) => api.getCellValue({ rowNode: api.getDisplayedRowAtIndex(row), colKey: "value", useFormatter: true });
    assert.equal(cellText(0), "1,234.57");

    model.push("config", { decimals: 1, abbreviateNumbers: true, statusBar: false, pagination: "on", pageSize: "50" });
    await settle(200);
    assert.equal(cellText(0), "1,234.6");
    assert.equal(cellText(1), "10.0M");
    assert.equal(api.getGridOption("statusBar"), undefined);
    assert.ok(el.querySelector(".ag-status-bar").classList.contains("ag-hidden"), "AG Grid hides the status bar");
    assert.equal(api.getGridOption("paginationPageSize"), 50);

    model.push("config", { pagination: "off" });
    await settle(200);
    assert.equal(api.getGridOption("pagination"), false);
    assert.ok(api.getGridOption("statusBar"), "the status bar is back");
  } finally {
    abort.abort();
    await settle(100);
  }
});

test("the card's menu resets column order and saves the transposed view", async () => {
  const data = [{ name: "A", x: 1, y: 2 }, { name: "B", x: 3, y: 4 }];
  const { model, el, abort } = await render({ data, definition: { columnsDefs: [{ field: "name" }, { field: "x" }, { field: "y" }] } });
  const action = (id) => model.emit("msg:custom", { kind: "workspace-event", name: "action", id });
  try {
    let api = await liveApi(el);
    api.applyColumnState({ state: [{ colId: "y" }, { colId: "x" }, { colId: "name" }], applyOrder: true });
    await settle();
    assert.deepEqual(api.getAllGridColumns().map((c) => c.getColId()), ["y", "x", "name"]);
    action("reset-columns");
    await settle();
    assert.deepEqual(api.getAllGridColumns().map((c) => c.getColId()), ["name", "x", "y"]);

    action("transpose");
    await settle(200);
    api = await liveApi(el);
    assert.deepEqual(api.getAllGridColumns().map((c) => c.getColDef().headerName), ["Name", "A", "B"]);
    assert.equal(model.get("state").transposed, true, "the choice is saved with the card");
    action("transpose");
    await settle(200);
    assert.deepEqual(api.getAllGridColumns().map((c) => c.getColId()), ["name", "x", "y"]);
  } finally {
    abort.abort();
    await settle(100);
  }

  const reopened = await render({ data, definition: { columnsDefs: [{ field: "name" }, { field: "x" }] }, state: { transposed: true } });
  try {
    const api = await liveApi(reopened.el);
    assert.deepEqual(api.getAllGridColumns().map((c) => c.getColDef().headerName), ["Name", "A", "B"]);
  } finally {
    reopened.abort.abort();
    await settle(100);
  }
});

test("Excel export, link cells, the row of the current parameter and change arrows", async () => {
  const definition = {
    wsRowIdColumn: "symbol",
    columnsDefs: [
      { field: "symbol", renderFn: "cellOnClick", renderFnParams: { actionType: "groupBy", groupBy: { paramName: "symbol" } } },
      { field: "price", renderFn: "showCellChange", decimalPlaces: 2 },
      { field: "site" },
    ],
  };
  const data = [{ symbol: "AAPL", price: 10, site: "https://apple.com" }, { symbol: "MSFT", price: 20, site: "https://microsoft.com" }];
  const { model, el, abort, exposed } = await render({ data, definition, params: { symbol: "MSFT" } });
  try {
    const api = await liveApi(el);
    assert.deepEqual(exposed.exportOptions().map((o) => o.id), ["csv", "xlsx"]);
    const workbook = exposed.exportData("xlsx");
    assert.ok(workbook && (workbook.size > 0 || workbook.length > 0), "an Excel file");

    const link = el.querySelector(".ag-table-chart-link");
    assert.equal(link?.textContent, "https://apple.com");
    link.click();
    await settle();
    assert.ok(notifications.some(([name, message]) => name === "core:ui:open-link" && message.url === "https://apple.com"));

    const active = () => [...el.querySelectorAll(".ag-row.ag-table-chart-row-active")].map((row) => row.getAttribute("row-id"));
    assert.deepEqual([...new Set(active())], ["MSFT"]);
    model.push("params", { symbol: "AAPL" });
    await settle();
    assert.deepEqual([...new Set(active())], ["AAPL"]);

    model.push("data", [{ symbol: "AAPL", price: 10.25, site: "https://apple.com" }, { symbol: "MSFT", price: 20, site: "https://microsoft.com" }]);
    await settle();
    const delta = el.querySelector('.ag-row[row-id="AAPL"] .ag-table-chart-delta');
    assert.equal(delta?.textContent, "▲ 0.25");
    assert.ok(api);
  } finally {
    abort.abort();
    await settle(100);
  }
});

test("double-clicking a header selects its column, and a cell its row", async () => {
  const { el, abort } = await render({ data: { columnDefs, rowData: rows } });
  try {
    const api = await liveApi(el);
    const header = el.querySelector('.ag-header-cell[col-id="name"]');
    header.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    const [range] = api.getCellRanges();
    assert.deepEqual(range.columns.map((c) => c.getColId()), ["name"]);
    assert.equal(range.endRow.rowIndex - range.startRow.rowIndex, rows.length - 1);

    const cell = el.querySelector('.ag-row[row-index="1"] .ag-cell[col-id="sales"]');
    cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    const [row] = api.getCellRanges();
    assert.equal(row.startRow.rowIndex, 1);
    assert.equal(row.columns.length, 3);
  } finally {
    abort.abort();
    await settle(100);
  }
});
