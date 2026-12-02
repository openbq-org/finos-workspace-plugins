import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Ajv from "ajv";

import { experimental, liveApi, makeModel, mount, notifications, settle } from "./dom.mjs";
import { drawStandalone, STANDALONE_TYPES, standaloneData, standaloneOptions, standaloneRoles } from "../src/ag-table-chart/agCharts.js";
import { chartMenuItem } from "../src/ag-table-chart/chartView.js";
import plugin from "../src/table.js";

const col = (id, extra = {}) => ({ id, label: id, numeric: false, ...extra });
const num = (id) => col(id, { numeric: true });

test("each AG Charts type takes its columns by name, by kind, or in the order cellRangeCols gives", () => {
  const prices = [col("day", { chartDataType: "time" }), num("Close"), num("open"), num("low"), num("high"), num("volume")];
  assert.deepEqual(standaloneRoles(prices, "candlestick"), { keys: { x: "day", open: "open", high: "high", low: "low", close: "Close" }, missing: [] });
  assert.equal(standaloneRoles(prices, "ohlc", ["day", "open", "high", "low", "volume"]).keys.close, "volume");
  assert.deepEqual(standaloneRoles([col("day"), num("price")], "candlestick").missing, ["high", "low", "close"]);
  assert.deepEqual(standaloneRoles([col("src"), col("dst"), num("flow")], "sankey").keys, { from: "src", to: "dst", size: "flow" });
  assert.deepEqual(standaloneRoles([col("source"), col("target"), num("value")], "chord").keys, { from: "source", to: "target", size: "value" });
  assert.deepEqual(standaloneRoles([col("name"), num("pnl")], "radialGauge"), { keys: { value: "pnl" }, missing: [] });
  assert.deepEqual(standaloneRoles([col("desk"), num("used"), num("notional"), num("limit")], "linearGauge").keys, { value: "used", max: "limit" }, "the top of the scale is taken by name only");
  assert.deepEqual(standaloneRoles([col("country"), num("gdp")], "mapShape").keys, { id: "country", color: "gdp" });
  assert.deepEqual(standaloneRoles([col("road"), num("traffic")], "mapLine").keys, { id: "road", size: "traffic" });
  assert.deepEqual(standaloneRoles([col("city"), num("lat"), num("lon"), num("people")], "mapMarker").keys, { latitude: "lat", longitude: "lon", size: "people" });
  assert.deepEqual(standaloneRoles([col("city")], "mapMarker").missing, ["latitude", "longitude"]);
});

test("the rows become the chart's data: numbers from text, dates from ISO text, incomplete rows left out", () => {
  const keys = { x: "d", open: "o", high: "h", low: "l", close: "c" };
  const data = standaloneData("candlestick", [
    { d: "2026-01-02", o: "10", h: 12, l: 9, c: 11 },
    { d: "2026-01-03", o: 11, h: null, l: 10, c: 12 },
    { d: "Q1", o: 1, h: 2, l: 0.5, c: 1.5 },
  ], keys);
  assert.equal(data.length, 2);
  assert.equal(data[0].x.toISOString(), "2026-01-02T00:00:00.000Z");
  assert.equal(data[0].open, 10);
  assert.equal(data[1].x, "Q1");
  assert.deepEqual(standaloneData("sankey", [{ a: "X", b: "Y", s: 3 }, { a: "X", b: "", s: 1 }], { from: "a", to: "b", size: "s" }), [{ from: "X", to: "Y", size: 3 }]);
});

const TOPOLOGY = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", properties: { name: "West" }, geometry: { type: "Polygon", coordinates: [[[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]] } },
    { type: "Feature", properties: { name: "East" }, geometry: { type: "Polygon", coordinates: [[[10, 0], [10, 10], [20, 10], [20, 0], [10, 0]]] } },
    { type: "Feature", properties: { name: "Road" }, geometry: { type: "LineString", coordinates: [[0, 5], [20, 5]] } },
  ],
};

test("a widget definition with a GeoJSON map and each new chart type passes the published definition schema", () => {
  const manifest = JSON.parse(readFileSync(new URL("../src/plugin.json", import.meta.url), "utf8"));
  const definition = manifest.contributes.widgets.find((w) => w.id === "table").handles[0].definition;
  const validate = new Ajv({ strict: false }).compile(definition);
  for (const chartType of STANDALONE_TYPES) {
    assert.ok(validate({ chartView: { enabled: true, chartType, topology: TOPOLOGY, topologyIdKey: "name", cellRangeCols: { [chartType]: ["a", "b"] } } }), `${chartType}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate({ chartView: { chartType: "mapShape", topology: { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Circle", coordinates: [0, 0] } }] } } }), false, "a shape GeoJSON does not have is refused");
  const artifact = manifest.contributes.widgets.find((w) => w.id === "table").artifact.data.properties.chartView.properties.chartType.enum;
  assert.deepEqual(STANDALONE_TYPES.filter((type) => !artifact.includes(type)), ["mapShape", "mapLine", "mapMarker"], "the chat's table takes every type but the maps, which need a topology");
});

test("the options of each AG Charts type", () => {
  const candle = standaloneOptions("candlestick", [{ x: "Q1", open: 1, high: 2, low: 0, close: 1 }], { names: { x: "Quarter", close: "Close" }, theme: "ag-default-dark" });
  assert.equal(candle.theme, "ag-default-dark");
  assert.deepEqual(candle.series, [{ type: "candlestick", xKey: "x", openKey: "open", highKey: "high", lowKey: "low", closeKey: "close", xName: "Quarter", closeName: "Close" }]);
  assert.deepEqual(standaloneOptions("chord", []).series, [{ type: "chord", fromKey: "from", toKey: "to", sizeKey: "size" }]);
  const gauge = standaloneOptions("linearGauge", [{ value: 40 }, { value: -10 }, { value: 90 }]);
  assert.deepEqual([gauge.type, gauge.value, gauge.scale], ["linear-gauge", 40, { min: -10, max: 90 }]);
  assert.deepEqual(standaloneOptions("radialGauge", []).scale, { min: 0, max: 1 });
  assert.deepEqual(standaloneOptions("radialGauge", [{ value: 72.4, max: 100 }, { value: 91, max: 100 }]).scale, { min: 0, max: 100 });
  const shape = standaloneOptions("mapShape", [{ id: "West", color: 3 }], { names: { color: "GDP" }, chartView: { topology: TOPOLOGY, topologyIdKey: "NAME" } });
  assert.equal(shape.topology, TOPOLOGY);
  assert.deepEqual(shape.series, [{ type: "map-shape-background" }, { type: "map-shape", idKey: "id", colorKey: "color", colorName: "GDP", topologyIdKey: "NAME" }]);
  const markers = standaloneOptions("mapMarker", [{ latitude: 1, longitude: 2 }], { chartView: { topology: TOPOLOGY } });
  assert.deepEqual(markers.series[1], { type: "map-marker", latitudeKey: "latitude", longitudeKey: "longitude" });
});

const SAMPLES = {
  candlestick: [{ x: new Date("2026-01-02T00:00:00Z"), open: 10, high: 12, low: 9, close: 11 }, { x: new Date("2026-01-03T00:00:00Z"), open: 11, high: 13, low: 10, close: 12 }],
  ohlc: [{ x: new Date("2026-01-02T00:00:00Z"), open: 10, high: 12, low: 9, close: 11 }, { x: new Date("2026-01-03T00:00:00Z"), open: 11, high: 13, low: 10, close: 12 }],
  sankey: [{ from: "Salary", to: "Budget", size: 5 }, { from: "Budget", to: "Rent", size: 2 }, { from: "Budget", to: "Food", size: 3 }],
  chord: [{ from: "EMEA", to: "APAC", size: 5 }, { from: "APAC", to: "Americas", size: 2 }, { from: "Americas", to: "EMEA", size: 3 }],
  radialGauge: [{ value: 62 }, { value: 80 }],
  linearGauge: [{ value: 62 }, { value: 80 }],
  mapShape: [{ id: "West", color: 3 }, { id: "East", color: 7 }],
  mapLine: [{ id: "Road", size: 4 }],
  mapMarker: [{ latitude: 5, longitude: 5, size: 3 }, { latitude: 5, longitude: 15, size: 9 }],
};

test("AG Charts Enterprise draws every one of these types from these options without an option warning", async () => {
  const said = [];
  const { warn, error } = console;
  console.warn = (...args) => said.push(args.join(" "));
  console.error = (...args) => said.push(args.join(" "));
  try {
    for (const type of STANDALONE_TYPES) {
      const el = document.createElement("div");
      el.style.width = "600px";
      el.style.height = "400px";
      document.body.append(el);
      const chart = drawStandalone(el, type, standaloneOptions(type, SAMPLES[type], { chartView: { topology: TOPOLOGY } }));
      await settle(60);
      assert.ok(chart.getOptions(), type);
      chart.destroy();
      el.remove();
    }
  } finally {
    console.warn = warn;
    console.error = error;
  }
  assert.deepEqual(said.filter((text) => /AG Charts/.test(text) && !/licen[cs]e|\*{3}|trial/i.test(text)), []);
});

const PRICES = [
  { day: "2026-01-02", open: 10, high: 12, low: 9, close: 11 },
  { day: "2026-01-03", open: 11, high: 13, low: 10, close: 12 },
  { day: "2026-01-04", open: 12, high: 12.5, low: 10.5, close: 11 },
];

test("the card's chart view draws a candlestick from the rows, keeps it, and adds it as a widget", async () => {
  const model = makeModel({ data: PRICES, definition: { chartView: { enabled: true, chartType: "candlestick" } } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    await liveApi(el);
    await settle(300);
    const chartEl = el.querySelector(".ag-table-chart-chart");
    assert.equal(chartEl.style.visibility, "visible");
    assert.ok(chartEl.childElementCount > 0, "AG Charts drew into the chart view");
    const saved = model.writes.filter(([key]) => key === "state").at(-1)?.[1];
    assert.deepEqual(saved?.chartView?.model, { standalone: true, chartType: "candlestick", columns: ["day", "open", "high", "low", "close"] });
    notifications.length = 0;
    model.emit("msg:custom", { kind: "workspace-event", name: "action", id: "add-chart-widget" });
    await settle(200);
    const added = notifications.find(([name]) => name === "core:dashboard:add-widget");
    assert.deepEqual(added?.[1].data.chartView, { enabled: true, chartType: "candlestick", cellRangeCols: { candlestick: ["day", "open", "high", "low", "close"] } });
  } finally {
    abort.abort();
    await settle(100);
  }
});

test("a map in the chart view without a topology says what it needs", async () => {
  const model = makeModel({ data: [{ country: "West", gdp: 3 }], definition: { chartView: { enabled: true, chartType: "mapShape" } } });
  const { el, abort } = mount();
  plugin.initialize({ model });
  notifications.length = 0;
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    await settle(300);
    assert.ok(notifications.some(([name, message]) => name === "core:ui:notify" && /chartView\.topology/.test(message.text)));
  } finally {
    abort.abort();
    await settle(100);
  }
});

test("the context menu draws a selection as a candlestick in a window over the grid, which Escape closes", async () => {
  const model = makeModel({ data: PRICES, definition: {} });
  const { el, abort } = mount();
  plugin.initialize({ model });
  await plugin.render({ model, el, signal: abort.signal, experimental });
  try {
    const api = await liveApi(el);
    await settle(100);
    api.addCellRange({ rowStartIndex: 0, rowEndIndex: 2, columns: ["day", "open", "high", "low", "close"] });
    const item = chartMenuItem(api);
    const candlestick = item.subMenu.find((group) => group.name === "Financial").subMenu.find((entry) => entry.name === "Candlestick");
    assert.equal(candlestick.disabled, false);
    candlestick.action();
    await settle(100);
    const panel = el.querySelector(".ag-chart-window");
    assert.ok(panel, "the window opens inside the card");
    assert.equal(panel.getAttribute("aria-label"), "Candlestick");
    assert.ok(panel.querySelector(".ag-chart-window-body").childElementCount > 0, "AG Charts drew in it");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    assert.equal(el.querySelector(".ag-chart-window"), null);
  } finally {
    abort.abort();
    await settle(100);
  }
});
