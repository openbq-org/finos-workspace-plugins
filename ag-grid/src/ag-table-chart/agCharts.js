import { AgCharts } from "ag-charts-enterprise";

export const STANDALONE = {
  candlestick: { label: "Candlestick", roles: ["x", "open", "high", "low", "close"], numbers: ["open", "high", "low", "close"], needs: "a date or category column and four number columns: open, high, low and close" },
  ohlc: { label: "OHLC", roles: ["x", "open", "high", "low", "close"], numbers: ["open", "high", "low", "close"], needs: "a date or category column and four number columns: open, high, low and close" },
  sankey: { label: "Sankey", roles: ["from", "to", "size"], numbers: ["size"], needs: "two text columns, from and to, and a number column" },
  chord: { label: "Chord", roles: ["from", "to", "size"], numbers: ["size"], needs: "two text columns, from and to, and a number column" },
  radialGauge: { label: "Radial gauge", roles: ["value", "max"], numbers: ["value", "max"], optional: ["max"], byName: ["max"], needs: "a number column" },
  linearGauge: { label: "Linear gauge", roles: ["value", "max"], numbers: ["value", "max"], optional: ["max"], byName: ["max"], needs: "a number column" },
  mapShape: { label: "Map shape", roles: ["id", "color"], numbers: ["color"], optional: ["color"], series: "map-shape", needs: "a text column of the map's feature names" },
  mapLine: { label: "Map line", roles: ["id", "size"], numbers: ["size"], optional: ["size"], series: "map-line", needs: "a text column of the map's feature names" },
  mapMarker: { label: "Map marker", roles: ["latitude", "longitude", "size"], numbers: ["latitude", "longitude", "size"], optional: ["size"], series: "map-marker", needs: "latitude and longitude columns" },
};

export const STANDALONE_TYPES = Object.keys(STANDALONE);

export function isStandalone(chartType) {
  return typeof chartType === "string" && Object.hasOwn(STANDALONE, chartType);
}

export function isMap(chartType) {
  return isStandalone(chartType) && Boolean(STANDALONE[chartType].series);
}

export function validTopology(topology) {
  return Boolean(topology) && typeof topology === "object" && topology.type === "FeatureCollection" && Array.isArray(topology.features);
}

const NAMED = {
  x: ["date", "time", "timestamp", "day", "period"],
  open: ["open"],
  high: ["high"],
  low: ["low"],
  close: ["close"],
  from: ["from", "source"],
  to: ["to", "target"],
  size: ["size", "value", "amount", "weight", "count"],
  value: ["value"],
  max: ["max", "limit", "target"],
  id: ["id", "name", "country", "region", "state"],
  color: ["color", "value"],
  latitude: ["latitude", "lat"],
  longitude: ["longitude", "lon", "lng", "long"],
};

export function standaloneRoles(columns, chartType, configured) {
  const spec = STANDALONE[chartType];
  const usable = columns.filter((c) => !c.hide && c.chartDataType !== "excluded" && c.id !== "__field");
  const known = new Set(usable.map((c) => c.id));
  const keys = {};
  if (Array.isArray(configured)) {
    spec.roles.forEach((role, i) => {
      if (known.has(configured[i])) keys[role] = configured[i];
    });
  }
  const taken = new Set(Object.values(keys));
  const free = () => usable.filter((c) => !taken.has(c.id));
  const named = (role) => free().find((c) => (NAMED[role] ?? []).some((name) => name === c.id.toLowerCase() || name === String(c.label ?? "").toLowerCase()));
  const isNumber = (c) => c.numeric || c.chartDataType === "series";
  for (const role of spec.roles) {
    if (keys[role]) continue;
    if ((spec.byName ?? []).includes(role)) {
      const pick = named(role);
      if (pick) {
        keys[role] = pick.id;
        taken.add(pick.id);
      }
      continue;
    }
    const pick = named(role)
      ?? (role === "x" ? free().find((c) => c.chartDataType === "time" || c.chartDataType === "category") : undefined)
      ?? (spec.numbers.includes(role) ? free().find(isNumber) : free().find((c) => !isNumber(c)));
    if (pick) {
      keys[role] = pick.id;
      taken.add(pick.id);
    }
  }
  const missing = spec.roles.filter((role) => !keys[role] && !(spec.optional ?? []).includes(role));
  return { keys, missing };
}

const DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function asNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function asCategory(value) {
  if (value instanceof Date) return value;
  if (typeof value === "string" && DATE.test(value.trim())) {
    const text = value.trim();
    const date = new Date(text.length === 10 ? `${text}T00:00:00Z` : text);
    return Number.isNaN(date.getTime()) ? text : date;
  }
  return value === null || value === undefined ? null : value;
}

export function standaloneData(chartType, rows, keys) {
  const spec = STANDALONE[chartType];
  const roles = spec.roles.filter((role) => keys[role]);
  const out = [];
  for (const row of rows) {
    const datum = {};
    let complete = true;
    for (const role of roles) {
      const raw = row[keys[role]];
      const value = spec.numbers.includes(role) ? asNumber(raw) : role === "x" ? asCategory(raw) : raw === null || raw === undefined || raw === "" ? null : String(raw);
      if (value === null) complete = false;
      datum[role] = value;
    }
    if (complete) out.push(datum);
  }
  return out;
}

function defined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

export function standaloneOptions(chartType, data, { names = {}, chartView = {}, theme } = {}) {
  const base = defined({ theme, background: { fill: "transparent" } });
  if (chartType === "candlestick" || chartType === "ohlc") {
    return {
      ...base,
      data,
      series: [defined({ type: chartType, xKey: "x", openKey: "open", highKey: "high", lowKey: "low", closeKey: "close", xName: names.x, openName: names.open, highName: names.high, lowName: names.low, closeName: names.close })],
    };
  }
  if (chartType === "sankey" || chartType === "chord") {
    return { ...base, data, series: [defined({ type: chartType, fromKey: "from", toKey: "to", sizeKey: "size", sizeName: names.size })] };
  }
  if (chartType === "radialGauge" || chartType === "linearGauge") {
    const values = data.map((d) => d.value);
    const value = values[0] ?? 0;
    const low = values.reduce((a, b) => Math.min(a, b), 0);
    const limit = data[0]?.max;
    const high = typeof limit === "number" && limit > low ? limit : values.reduce((a, b) => Math.max(a, b), low);
    return { ...base, type: chartType === "radialGauge" ? "radial-gauge" : "linear-gauge", value, scale: { min: low, max: high > low ? high : low + 1 } };
  }
  const spec = STANDALONE[chartType];
  const present = (role) => data.length > 0 && role in data[0];
  const keyOf = { id: "idKey", color: "colorKey", size: "sizeKey", latitude: "latitudeKey", longitude: "longitudeKey" };
  const nameOf = { color: "colorName", size: "sizeName", latitude: "latitudeName", longitude: "longitudeName" };
  const series = { type: spec.series };
  for (const role of spec.roles) {
    if (!present(role)) continue;
    series[keyOf[role]] = role;
    if (nameOf[role] && names[role]) series[nameOf[role]] = names[role];
  }
  if (spec.series !== "map-marker") series.topologyIdKey = chartView.topologyIdKey || "name";
  return { ...base, data, topology: chartView.topology, series: [{ type: "map-shape-background" }, series] };
}

export function drawStandalone(container, chartType, options) {
  return chartType === "radialGauge" || chartType === "linearGauge" ? AgCharts.createGauge({ ...options, container }) : AgCharts.create({ ...options, container });
}

export function gridRows(api, columnIds, range = null) {
  const count = api.getDisplayedRowCount();
  const first = Math.max(0, range?.rowStartIndex ?? 0);
  const last = Math.min(count - 1, range?.rowEndIndex ?? count - 1);
  const rows = [];
  for (let i = first; i <= last; i += 1) {
    const node = api.getDisplayedRowAtIndex(i);
    if (!node || node.group || !node.data) continue;
    rows.push(Object.fromEntries(columnIds.map((id) => [id, api.getCellValue({ rowNode: node, colKey: id })])));
  }
  return rows;
}

export function standaloneTheme(api, fallback) {
  const name = api.getGridOption?.("chartThemes")?.[0];
  if (typeof name !== "string") return fallback;
  return api.getGridOption?.("customChartThemes")?.[name] ?? name;
}

export function standaloneChart(api, chartType, columns, { configured = null, range = null, chartView = {}, theme }) {
  const spec = STANDALONE[chartType];
  if (spec.series && !validTopology(chartView.topology)) return { problem: `A ${spec.label.toLowerCase()} chart needs chartView.topology, a GeoJSON FeatureCollection, in the widget's definition.` };
  const { keys, missing } = standaloneRoles(columns, chartType, configured);
  if (missing.length) return { problem: `A ${spec.label.toLowerCase()} chart needs ${spec.needs}.` };
  const labels = new Map(columns.map((c) => [c.id, c.label ?? c.id]));
  const names = Object.fromEntries(Object.entries(keys).map(([role, id]) => [role, labels.get(id)]));
  const data = standaloneData(chartType, gridRows(api, Object.values(keys), range), keys);
  return { keys, columns: spec.roles.map((role) => keys[role] ?? null), options: standaloneOptions(chartType, data, { names, chartView, theme }) };
}

export function openChartWindow({ host, title, chartType, options }) {
  const panel = document.createElement("div");
  panel.className = "ag-chart-window";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", title);
  const bar = document.createElement("div");
  bar.className = "ag-chart-window-bar";
  const name = document.createElement("span");
  name.textContent = title;
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close";
  close.setAttribute("aria-label", `Close the ${title} chart`);
  const body = document.createElement("div");
  body.className = "ag-chart-window-body";
  bar.append(name, close);
  panel.append(bar, body);
  host.append(panel);
  const chart = drawStandalone(body, chartType, options);
  const onKey = (event) => {
    if (event.key === "Escape") remove();
  };
  function remove() {
    document.removeEventListener("keydown", onKey);
    try {
      chart.destroy();
    } catch {}
    panel.remove();
  }
  close.addEventListener("click", remove);
  document.addEventListener("keydown", onKey);
  close.focus();
  return { chart, element: panel, close: remove };
}
