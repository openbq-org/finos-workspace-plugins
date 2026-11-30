import assert from "node:assert/strict";
import { test } from "node:test";

import { experimental, liveApi, makeModel, mount, notifications, settle } from "./dom.mjs";
import { axisNumber, CHART_CELL_LIMIT, CHART_TYPES, chartMenuItem, chartOverrides, mergeOverrides, periodLabel, typeForRows } from "../src/ag-table-chart/chartView.js";
import { numberLike, transpose } from "../src/ag-table-chart/columns.js";
import { contextMenuItems } from "../src/grid.js";
import plugin, { normalizeData } from "../src/table.js";

test("every chart type of AG Grid 34, including stacked lines and funnels", () => {
  for (const type of ["stackedLine", "normalizedLine", "funnel", "coneFunnel", "pyramid"]) assert.ok(CHART_TYPES.includes(type), type);
});

test("the chart's look: axis titles, short numbers, zoom, period labels and one colour per bar", () => {
  const o = chartOverrides({ xLabel: "Quarter", yLabel: "Revenue (USD)", dateLabels: "quarter" }, "groupedColumn");
  assert.deepEqual(o.common.axes.category.title, { enabled: true, text: "Quarter" });
  assert.deepEqual(o.common.axes.number.title, { enabled: true, text: "Revenue (USD)" });
  assert.equal(o.common.axes.number.label.formatter({ value: 45e9 }), "45B");
  assert.equal(o.common.axes.category.label.formatter({ value: "2024-08-15" }), "Q3 2024");
  assert.equal(o.common.axes.category.label.formatter({ value: "Apple" }), "Apple");
  assert.deepEqual(o.common.zoom, { enabled: true });
  assert.equal(o.common.background.fill, "transparent");
  assert.equal(chartOverrides({}, "pie").common.axes, undefined, "a pie has no axes");

  const nav = chartOverrides({ chartNavigatorEnabled: false }, "line", { navigator: true, miniChart: true });
  assert.deepEqual(nav.common.navigator, { enabled: true, miniChart: { enabled: true } }, "the card's setting wins");
  assert.equal(chartOverrides({ chartNavigatorEnabled: true }, "line", { navigator: false }).common.navigator, undefined);

  const bars = chartOverrides({}, "groupedColumn", { distinctColors: true });
  const fill = (name) => bars.bar.series.itemStyler({ datum: { name }, xKey: "name" }).fill;
  assert.notEqual(fill("A"), fill("B"));
  assert.equal(fill("A"), fill("A"));
  assert.equal(chartOverrides({}, "line", { distinctColors: true }).bar.series.itemStyler, undefined, "one colour per bar is for bar charts");
  assert.equal(typeof bars.bar.series.tooltip.renderer, "function", "bars keep the tooltip with their colours");
});

test("short axis numbers, fiscal periods, single-row lines and merged overrides", () => {
  assert.deepEqual([axisNumber(1500), axisNumber(2.5e6), axisNumber(-3.2e9), axisNumber(4e12), axisNumber(12.345)], ["1.5K", "2.5M", "-3.2B", "4T", "12.35"]);
  assert.equal(periodLabel("2024-02-01", "quarter"), "Q1 2024");
  assert.equal(periodLabel(new Date(Date.UTC(2023, 11, 31)), "year"), "FY 2023");
  assert.equal(periodLabel("2024-02-01", "date"), null);
  assert.equal(typeForRows("line", 1), "groupedColumn");
  assert.equal(typeForRows("line", 5), "line");
  assert.equal(typeForRows("pie", 1), "pie");
  assert.deepEqual(mergeOverrides({ common: { a: 1, b: { c: 2 } } }, { common: { b: { d: 3 } } }), { common: { a: 1, b: { c: 2, d: 3 } } });
});

test("money and percent texts in a series column chart as numbers and show as written", () => {
  assert.equal(numberLike("$1,234.50"), 1234.5);
  assert.equal(numberLike("(2.5M)"), -2.5e6);
  assert.equal(numberLike("n/a"), null);
  const { columnDefs } = normalizeData([{ name: "A", sales: "$1.5M" }, { name: "B", sales: "$900K" }], { columnsDefs: [{ field: "name" }, { field: "sales", chartDataType: "series" }] });
  const sales = columnDefs[1];
  assert.equal(sales.valueGetter({ data: { sales: "$1.5M" } }), 1.5e6);
  assert.equal(sales.valueFormatter({ data: { sales: "$1.5M" }, context: {} }), "$1.5M");
  assert.equal(sales.filter, "agNumberColumnFilter");
});

test("a transposed row of numbers charts as a series, and an answer may carry its chartView", () => {
  const { columnDefs } = transpose([{ name: "Q1", a: 1, b: 2 }, { name: "Notes", a: "x", b: "y" }], [{ field: "name" }, { field: "a" }, { field: "b" }]);
  assert.deepEqual(columnDefs.map((c) => c.chartDataType ?? null), ["category", "series", null]);
  assert.deepEqual(normalizeData({ columnDefs: [{ field: "x" }], rowData: [{ x: 1 }], chartView: { enabled: true, chartType: "line" } }).table.chartView, { enabled: true, chartType: "line" });
});

function fakeApi(ranges, numericIds) {
  const column = (id) => ({ getColId: () => id, getColDef: () => (numericIds.includes(id) ? { type: "numericColumn" } : {}) });
  return {
    getCellRanges: () => ranges.map((r) => ({ startRow: { rowIndex: r.from }, endRow: { rowIndex: r.to }, columns: r.columns.map(column) })),
    created: [],
    createRangeChart(params) { this.created.push(params); },
  };
}

test("the context menu's Chart item: every chart type AG Grid charts a range with, enough number columns, and a cell limit", () => {
  const api = fakeApi([{ from: 0, to: 9, columns: ["name", "sales"] }], ["sales"]);
  const item = chartMenuItem(api);
  assert.equal(item.name, "Chart");
  assert.equal(item.disabled, false);
  const drawnByAgCharts = ["Financial", "Flow", "Gauge", "Map"];
  const offered = item.subMenu.filter((group) => !drawnByAgCharts.includes(group.name)).flatMap((group) => group.subMenu ?? [group]).map((entry) => {
    entry.action();
    return api.created.pop().chartType;
  });
  const aliasesAndSettingsOnly = ["column", "bar", "doughnut", "customCombo"];
  assert.deepEqual(offered.toSorted(), CHART_TYPES.filter((type) => !aliasesAndSettingsOnly.includes(type)).toSorted());
  assert.deepEqual(item.subMenu.map((group) => group.name), ["Column", "Bar", "Line", "Area", "Pie", "Scatter", "Polar", "Statistical", "Hierarchical", "Specialized", "Funnel", "Combination", ...drawnByAgCharts]);
  const agChartsItems = item.subMenu.filter((group) => drawnByAgCharts.includes(group.name)).flatMap((group) => group.subMenu);
  assert.deepEqual(agChartsItems.map((entry) => entry.name), ["Candlestick", "OHLC", "Sankey", "Chord", "Radial gauge", "Linear gauge", "Map shape", "Map line", "Map marker"]);
  const state = Object.fromEntries(agChartsItems.map((entry) => [entry.name, entry.disabled ? entry.tooltip : "on"]));
  assert.match(state.Candlestick, /open, high, low and close in the selection/);
  assert.match(state.Sankey, /two text columns/);
  assert.equal(state["Radial gauge"], "on");
  assert.match(state["Map shape"], /chartView\.topology/);
  const scatter = item.subMenu.find((i) => i.name === "Scatter").subMenu.find((i) => i.name === "Scatter");
  assert.equal(scatter.disabled, true, "scatter needs two number columns");
  const grouped = item.subMenu.find((i) => i.name === "Column").subMenu[0];
  grouped.action();
  assert.equal(api.created[0].chartType, "groupedColumn");
  assert.deepEqual(api.created[0].cellRange, { rowStartIndex: 0, rowEndIndex: 9, columns: ["name", "sales"] });
  assert.ok(api.created[0].chartThemeOverrides.common.axes, "the chart gets the plugin's look");

  const huge = chartMenuItem(fakeApi([{ from: 0, to: CHART_CELL_LIMIT, columns: ["a", "b"] }], ["a", "b"]));
  assert.equal(huge.disabled, true);
  assert.match(huge.tooltip, /200,000/);

  const items = contextMenuItems({ api, defaultItems: ["copy", "chartRange", "export"] });
  assert.deepEqual(items.map((i) => i.name ?? i), ["copy", "Chart", "export"]);
});

async function render(values) {
  const model = makeModel(values);
  const { el, abort } = mount();
  const exposed = plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  await settle();
  return { model, el, abort, exposed };
}

const chartToggle = (model, chart) => model.push("config", { ...(model.get("config") || {}), chart });

test("the card's Chart toggle says so, and goes back off, when no column can be charted or charts are off", async () => {
  const { model, abort } = await render({ data: [{ name: "a", note: "x" }], definition: { chartView: { enabled: false } } });
  try {
    notifications.length = 0;
    chartToggle(model, true);
    await settle(50);
    assert.ok(notifications.some(([name, msg]) => name === "core:ui:notify" && /No series data/.test(msg.text)));
    assert.equal(model.get("config").chart, false);
  } finally {
    abort.abort();
    await settle(100);
  }
  const off = await render({ data: [{ name: "a", n: 1 }], definition: { enableCharts: false } });
  try {
    notifications.length = 0;
    chartToggle(off.model, true);
    await settle(50);
    assert.ok(notifications.some(([name, msg]) => name === "core:ui:notify" && /Charts are off/.test(msg.text)));
    assert.equal(off.model.get("config").chart, false);
  } finally {
    off.abort.abort();
    await settle(100);
  }
});

test("the card's Chart toggle switches between the chart and the table, each keeping its state", async () => {
  const data = [{ name: "a", tvl: 1 }, { name: "b", tvl: 2 }];
  const { model, el, abort } = await render({ data, definition: { columnsDefs: [{ field: "name", chartDataType: "category" }, { field: "tvl", chartDataType: "series" }] } });
  try {
    const api = await liveApi(el);
    const chart = el.querySelector(".ag-table-chart-chart");
    assert.equal(chart.style.visibility, "hidden");
    api.applyColumnState({ state: [{ colId: "tvl", sort: "desc" }] });
    chartToggle(model, true);
    await settle(300);
    assert.equal(chart.style.visibility, "visible");
    const chartType = api.getChartModels()[0]?.chartType;
    assert.ok(chartType);
    chartToggle(model, false);
    await settle(100);
    assert.equal(chart.style.visibility, "hidden");
    assert.deepEqual(api.getColumnState().filter((c) => c.sort).map((c) => [c.colId, c.sort]), [["tvl", "desc"]], "the table keeps its sort");
    chartToggle(model, true);
    await settle(300);
    assert.equal(api.getChartModels()[0]?.chartType, chartType, "the chart comes back as it was");
  } finally {
    abort.abort();
    await settle(100);
  }
});

test("a static chat artifact opens as a chart without rendering card controls", async () => {
  const model = makeModel({
    capabilities: ["core:default", "core:data:read", "core:state:write", "core:ui:notify"],
    definition: {},
    data: {
      rowData: [{ name: "a", tvl: 1 }, { name: "b", tvl: 2 }],
      columnDefs: [{ field: "name", chartDataType: "category" }, { field: "tvl", chartDataType: "series" }],
      chartView: { enabled: true, chartType: "groupedColumn" },
    },
  });
  const set = model.set.bind(model);
  model.set = (key, value) => {
    if (key === "config") throw new Error("Artifact configuration is read-only");
    set(key, value);
  };
  const { el, abort } = mount();
  plugin.initialize({ model });
  try {
    await plugin.render({ model, el, signal: abort.signal, experimental });
    const api = await liveApi(el);
    const container = el.querySelector(".ag-grid-container");
    assert.deepEqual([...container.children].map((child) => child.className), ["ag-grid-filter-bar", "ag-table-chart-body"]);
    const chart = el.querySelector(".ag-table-chart-chart");
    await settle(150);
    assert.equal(chart.style.visibility, "visible");
    assert.ok(api.getChartModels()[0]);
  } finally {
    abort.abort();
    await settle(100);
  }
});

test("the chart view adds its chart as a dashboard widget, and draws a pivot chart in pivot mode", async () => {
  const data = [{ name: "A", desk: "X", tvl: 5 }, { name: "B", desk: "Y", tvl: 50 }, { name: "C", desk: "X", tvl: 500 }];
  const definition = { chartView: { enabled: true, chartType: "line", xLabel: "Asset" }, columnsDefs: [{ field: "name", chartDataType: "category" }, { field: "desk" }, { field: "tvl", chartDataType: "series" }] };
  const { model, el, abort } = await render({ data, definition });
  try {
    const api = await liveApi(el);
    await settle(200);
    const [chart] = api.getChartModels();
    assert.equal(chart.chartType, "line");
    notifications.length = 0;
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "add-chart-widget" });
    await settle(200);
    const added = notifications.find(([name]) => name === "core:dashboard:add-widget");
    assert.ok(added, "the host is asked to add a widget");
    assert.equal(added[1].widget, "table");
    assert.deepEqual(added[1].data.chartView, { enabled: true, chartType: "line" });
    assert.deepEqual(added[1].data.columnDefs.map((c) => [c.field, c.chartDataType]), [["name", "category"], ["tvl", "series"]]);
    assert.deepEqual(added[1].data.rowData, [{ name: "A", tvl: 5 }, { name: "B", tvl: 50 }, { name: "C", tvl: 500 }]);

    model.push("config", { chartDistinctColors: true, chartNavigator: true });
    await settle(300);
    assert.equal(api.getChartModels().length, 1, "the chart is drawn again with the card's settings");
  } finally {
    abort.abort();
    await settle(100);
  }

  const pivot = await render({ data, definition: { chartView: { enabled: false, chartType: "groupedColumn" }, columnsDefs: [{ field: "name" }, { field: "desk", rowGroup: true }, { field: "tvl", aggFunc: "sum" }] } });
  try {
    const api = await liveApi(pivot.el);
    api.setGridOption("pivotMode", true);
    await settle(100);
    chartToggle(pivot.model, true);
    await settle(300);
    assert.equal(api.getChartModels()[0]?.modelType, "pivot");
  } finally {
    pivot.abort.abort();
    await settle(100);
  }
});


test("the chart tooltip: the category as heading, the value in full, and wrapped categories unwrapped", async () => {
  const { tooltipRenderer, categoryValue } = await import("../src/ag-table-chart/chartView.js");
  const wrapped = { id: 3, value: "2024-08-15", toString: () => "2024-08-15" };
  assert.equal(categoryValue(wrapped), "2024-08-15");
  const out = tooltipRenderer("quarter")({ datum: { quarter: wrapped, revenue: 45123456.789 }, xKey: "quarter", yKey: "revenue", yName: "Revenue" });
  assert.deepEqual(out, { heading: "Q3 2024", title: "Revenue", data: [{ label: "Revenue", value: "45,123,456.79" }] });
  const pie = tooltipRenderer()({ datum: { desk: "FX", n: 12 }, calloutLabelKey: "desk", angleKey: "n", angleName: "Trades" });
  assert.equal(pie.heading, "FX");
  assert.equal(pie.data[0].value, "12");
  assert.equal(chartOverrides({}, "groupedColumn").common.axes.category.label.formatter({ value: { id: 0, value: "2024-02-01", toString: () => "x" } }), "2024-02-01");
});

test("the organization's chart colours and font become a chart theme", async () => {
  const { chartThemesFor, orgChartLook, orgChartThemes } = await import("../src/grid.js");
  assert.equal(orgChartLook({}), null);
  assert.deepEqual(orgChartLook({ chartColors: "#123456, red, url(x), #abc", chartFontFamily: "Inter, sans-serif" }), { colors: ["#123456", "red", "#abc"], font: "Inter, sans-serif" });
  const themes = orgChartThemes({ chartColors: "#123456,#654321" });
  assert.deepEqual(themes["org-dark"], { baseTheme: "ag-default-dark", palette: { fills: ["#123456", "#654321"], strokes: ["#123456", "#654321"] } });
  assert.equal(chartThemesFor("light", { chartColors: "#123456" })[0], "org-light");
  assert.equal(chartThemesFor("dark", {})[0], "ag-default-dark");
});

test("a pivot chart is added as a widget of the pivot table flattened, and charts use the organization's theme", async () => {
  const data = [
    { region: "EU", desk: "FX", year: "2025", tvl: 5 },
    { region: "EU", desk: "FX", year: "2026", tvl: 7 },
    { region: "US", desk: "Rates", year: "2025", tvl: 50 },
    { region: "US", desk: "Rates", year: "2026", tvl: 70 },
  ];
  const definition = { chartView: { enabled: false, chartType: "groupedColumn" }, columnsDefs: [{ field: "region", rowGroup: true }, { field: "desk" }, { field: "year", pivot: true }, { field: "tvl", aggFunc: "sum" }] };
  const { model, el, abort } = await render({ data, definition, adminSettings: { chartColors: "#123456,#654321" } });
  try {
    const api = await liveApi(el);
    api.setGridOption("pivotMode", true);
    await settle(150);
    chartToggle(model, true);
    await settle(300);
    const [chart] = api.getChartModels();
    assert.equal(chart.modelType, "pivot");
    assert.equal(chart.chartThemeName, "org-light", "the organization's chart theme");
    notifications.length = 0;
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "add-chart-widget" });
    await settle(200);
    const added = notifications.find(([name]) => name === "core:dashboard:add-widget")?.[1];
    assert.ok(added, "the pivot chart is added");
    assert.deepEqual(added.data.columnDefs.map((c) => [c.field, c.headerName, c.chartDataType]), [["group", "Region", "category"], ["p0", "2025 Tvl", "series"], ["p1", "2026 Tvl", "series"]]);
    assert.deepEqual(added.data.rowData, [{ group: "EU", p0: 5, p1: 7 }, { group: "US", p0: 50, p1: 70 }]);
    assert.deepEqual(added.data.chartView, { enabled: true, chartType: "groupedColumn" });
  } finally {
    abort.abort();
    await settle(100);
  }
});
