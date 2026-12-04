import { describePanels, dropNulls, fromEngine, jsonSize } from "./view.js";

export const SAMPLE_ROWS = 5;
export const CELL_CHARS = 200;
export const CONTEXT_BYTES = 200 * 1024;
export const NON_CHART_PLUGINS = new Set(["Datagrid", "Summary", "Debug"]);

export const EXPORTS = [
  { id: "csv", label: "View (CSV)", extension: "csv", mime: "text/csv", method: "csv" },
  { id: "csv-all", label: "All rows (CSV)", extension: "csv", mime: "text/csv", method: "csv-all" },
  { id: "json", label: "View (JSON)", extension: "json", mime: "application/json", method: "json" },
  { id: "ndjson", label: "View (NDJSON)", extension: "ndjson", mime: "application/x-ndjson", method: "ndjson" },
  { id: "arrow", label: "View (Arrow)", extension: "arrow", mime: "application/vnd.apache.arrow.stream", method: "arrow" },
  { id: "arrow-zstd", label: "View (Arrow, ZSTD)", extension: "arrow", mime: "application/vnd.apache.arrow.stream", method: "arrow-zstd" },
  { id: "html", label: "View (HTML)", extension: "html", mime: "text/html", method: "html" },
  { id: "config", label: "View configuration (JSON)", extension: "json", mime: "application/json", method: "json-config" },
];

export const IMAGE_EXPORT = { id: "image", label: "Chart (PNG)", extension: "png", mime: "image/png", method: "plugin" };
export const SELECTED_EXPORT = { id: "csv-selected", label: "Selection (CSV)", extension: "csv", mime: "text/csv", method: "csv-selected" };

export const MAX_AGENT_ROWS = 200000;
export const MAX_AGENT_BYTES = 24 * 1024 * 1024;

const iso = (value, kind) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return value;
  const text = new Date(value).toISOString();
  return kind === "date" ? text.slice(0, 10) : `${text.slice(0, 19)}Z`;
};

export function readableRows(rows, schema = {}) {
  const dated = Object.entries(schema).filter(([, kind]) => kind === "date" || kind === "datetime");
  if (!dated.length) return rows;
  return rows.map((row) => {
    const out = { ...row };
    for (const [name, kind] of dated) if (name in out) out[name] = iso(out[name], kind);
    return out;
  });
}

export function leafRows(rows, groupBy = []) {
  if (!groupBy.length) return rows.map(({ __ROW_PATH__, ...row }) => row);
  return rows
    .filter((row) => Array.isArray(row.__ROW_PATH__) && row.__ROW_PATH__.length === groupBy.length)
    .map(({ __ROW_PATH__, ...row }) => ({ ...row, ...Object.fromEntries(groupBy.map((name, i) => [name, __ROW_PATH__[i]])) }));
}

export function fitRows(rows, limit = MAX_AGENT_BYTES) {
  const size = jsonSize(rows);
  if (size <= limit || !rows.length) return rows;
  return rows.slice(0, Math.max(1, Math.floor((limit / size) * rows.length * 0.95)));
}

async function mainTable(card) {
  const token = await card.viewer.saveWorkspace().catch(() => null);
  const name = Object.values(token?.panels ?? {})[0]?.table ?? card.source.hosted()[0];
  return name ? card.source.tableOf(name).catch(() => null) : null;
}

export async function agentRows(card) {
  const table = await mainTable(card);
  const types = (await table?.schema().catch(() => null)) ?? {};
  if (card.model.get("meta")?.widgetId === "virtual") {
    const view = await card.viewer.getView();
    const config = await view.get_config();
    const schema = { ...types, ...(await view.schema()) };
    return fitRows(readableRows(leafRows(await view.to_json({ end_row: MAX_AGENT_ROWS }), config.group_by ?? []), schema));
  }
  if (!table) return [];
  const view = await table.view();
  try {
    return fitRows(readableRows(await view.to_json({ end_row: MAX_AGENT_ROWS }), types));
  } finally {
    await view.delete().catch(() => {});
  }
}

export const trimCell = (value) => (typeof value === "string" && value.length > CELL_CHARS ? `${value.slice(0, CELL_CHARS)}…` : value);
export const trimRows = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, trimCell(value)])));

export function limitContext(context, limit = CONTEXT_BYTES) {
  const out = structuredClone(context);
  for (const table of [...out.tables].reverse()) {
    if (jsonSize(out) <= limit) break;
    delete table.sample;
  }
  if (jsonSize(out) > limit) delete out.view;
  return out;
}

async function activePlugin(viewer) {
  try {
    return (await viewer.save())?.plugin ?? null;
  } catch {
    return null;
  }
}

async function hasSelection(viewer) {
  try {
    return Boolean(await viewer.getSelection?.());
  } catch {
    return false;
  }
}

export async function buildContext(card) {
  const { source, viewer } = card;
  const tables = [];
  for (const name of source.hosted()) {
    const table = await source.tableOf(name).catch(() => null);
    if (!table) continue;
    const entry = dropNulls({ name, schema: source.schemas().get(name) ?? (await table.schema().catch(() => null)), rows: await table.size().catch(() => null) });
    const view = await table.view().catch(() => null);
    if (view) {
      try {
        entry.sample = trimRows(readableRows(await view.to_json({ end_row: SAMPLE_ROWS }), entry.schema ?? {}));
      } catch {
        entry.sample = [];
      } finally {
        await view.delete().catch(() => {});
      }
    }
    tables.push(entry);
  }
  let token = null;
  try {
    token = fromEngine(await viewer.saveWorkspace());
  } catch {}
  const context = { tables, panels: describePanels(token), view: token ?? undefined };
  if (card.lastError()) context.error = card.lastError();
  return limitContext(context);
}

export function exportsFor(getCard) {
  return {
    async exportOptions() {
      const card = getCard();
      if (!card?.isLoaded()) return [];
      const options = [...EXPORTS];
      const plugin = await activePlugin(card.viewer);
      if (plugin && !NON_CHART_PLUGINS.has(plugin)) options.push(IMAGE_EXPORT);
      if (await hasSelection(card.viewer)) options.push(SELECTED_EXPORT);
      return options.map(({ method, ...option }) => option);
    },
    async exportData(id) {
      const card = getCard();
      const option = [...EXPORTS, IMAGE_EXPORT, SELECTED_EXPORT].find((candidate) => candidate.id === id);
      if (!card || !option) return null;
      return (await card.viewer.export({ method: option.method })) ?? null;
    },
    async copilotContext() {
      const card = getCard();
      return card?.isLoaded() ? buildContext(card) : null;
    },
    async copilotRows() {
      const card = getCard();
      return card?.isLoaded() ? agentRows(card) : [];
    },
  };
}
