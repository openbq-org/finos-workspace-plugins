import { dropNulls, fromEngine, jsonSize, MAIN_PANEL, VIEW_KEYS } from "./view.js";

export const ARTIFACT_BYTES = 200 * 1024;
export const ARTIFACT_ROWS = 5000;
export const ACTIONS = { SIDEBAR: "sidebar", STATIC: "static", RESET: "reset", COPY_CSV: "copy-csv", COPY_VIEW: "copy-view" };

export function fitTables(tables, budget = ARTIFACT_BYTES) {
  const out = structuredClone(tables);
  let limit = ARTIFACT_ROWS;
  const size = () => jsonSize({ tables: out });
  for (const entry of Object.values(out)) entry.rows = entry.rows.slice(0, limit);
  while (size() > budget && limit > 1) {
    limit = Math.floor(limit / 2);
    for (const entry of Object.values(out)) entry.rows = entry.rows.slice(0, limit);
  }
  return { tables: out, limit };
}

export function panelView(token) {
  const panels = Object.entries(token?.panels ?? {});
  const [, panel] = panels.find(([id]) => id === MAIN_PANEL) ?? panels[0] ?? [];
  if (!panel) return null;
  const view = { table: panel.table };
  for (const key of VIEW_KEYS) if (panel[key] !== undefined && key !== "plugin_config" && key !== "columns_config") view[key] = panel[key];
  return view;
}

export async function snapshotTables(card) {
  const tables = {};
  for (const name of card.source.tables?.tableNames() ?? []) {
    const table = card.source.tables.get(name);
    const view = await table.view();
    try {
      const rows = await view.to_json({ end_row: ARTIFACT_ROWS });
      tables[name] = { rows: rows.map(dropNulls), schema: card.source.tables.schemaOf(name) };
      const index = card.source.tables.index(name);
      if (index !== undefined) tables[name].index = index;
    } finally {
      await view.delete();
    }
  }
  return tables;
}

export async function staticData(card) {
  const { tables } = fitTables(await snapshotTables(card));
  const token = fromEngine(await card.viewer.saveWorkspace());
  const data = { tables };
  const joins = card.source.tables.joinSpecs().map(({ right_on: rightOn, ...spec }) => ({ ...spec, ...(rightOn ? { right_on: rightOn } : {}) }));
  if (joins.length) data.joins = joins;
  const view = panelView(token);
  if (view) data.view = view;
  return data;
}

export async function runAction(card, id) {
  const { viewer, invoke, notify } = card;
  if (id === ACTIONS.SIDEBAR) return viewer.toggleConfig();
  if (id === ACTIONS.RESET) return card.reset();
  if (id === ACTIONS.COPY_CSV) {
    await invoke("core:clipboard:write", { text: String(await viewer.export({ method: "csv" })) });
    return notify("success", "The view is on the clipboard as CSV.");
  }
  if (id === ACTIONS.COPY_VIEW) {
    await invoke("core:clipboard:write", { text: JSON.stringify(fromEngine(await viewer.saveWorkspace())) });
    return notify("success", "The view is on the clipboard as JSON.");
  }
  if (id === ACTIONS.STATIC) {
    if (!card.source.tables) return notify("warning", "A static widget needs rows in the card.");
    await invoke("core:dashboard:add-widget", { widget: "table", data: await staticData(card) });
  }
  return undefined;
}
