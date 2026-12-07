import PLUGIN_META from "./plugins.meta.json" with { type: "json" };
import { isPlainObject } from "./rows.js";

export const MAIN_PANEL = "main";
export const MAX_CONFIG_BYTES = 32 * 1024;
export const MAX_VIEW_CHARS = 24000;
export const VIEW_KEYS = [
  "plugin",
  "title",
  "theme",
  "columns",
  "group_by",
  "split_by",
  "sort",
  "filter",
  "filter_op",
  "expressions",
  "aggregates",
  "windows",
  "group_rollup_mode",
  "split_rollup_mode",
  "group_by_depth",
  "plugin_config",
  "columns_config",
];

export const PANEL_KEYS = [...VIEW_KEYS, "table", "version", "settings"];

export const RESET_VIEW = {
  plugin: "Datagrid",
  group_by: [],
  split_by: [],
  sort: [],
  filter: [],
  expressions: {},
  aggregates: {},
  plugin_config: {},
  columns_config: {},
};

const SLOTS = new Map(PLUGIN_META.filter((plugin) => plugin.slots.length > 1).map((plugin) => [plugin.name, plugin.slots]));
export const slotsOf = (plugin) => SLOTS.get(plugin) ?? null;

export function engineColumns(columns, slots) {
  if (!slots || !isPlainObject(columns)) return columns;
  const out = [...slots.slice(0, -1).map((slot) => columns[slot] ?? null), ...(columns[slots.at(-1)] ?? [])];
  while (out.length && out.at(-1) === null) out.pop();
  return out;
}

export function plainColumns(columns, slots) {
  if (!Array.isArray(columns)) return columns;
  if (!slots) return columns.filter((name) => name !== null);
  const named = slots.slice(0, -1).map((slot, i) => [slot, columns[i]]).filter(([, name]) => typeof name === "string");
  const rest = columns.slice(slots.length - 1).filter((name) => typeof name === "string");
  return Object.fromEntries(rest.length ? [...named, [slots.at(-1), rest]] : named);
}

const isNames = (value) => Array.isArray(value) && value.every((name) => typeof name === "string");

function columnProblem(panel) {
  if (!isPlainObject(panel) || panel.columns === undefined) return null;
  const plugin = typeof panel.plugin === "string" ? panel.plugin : "Datagrid";
  const slots = slotsOf(plugin);
  if (!slots) return isNames(panel.columns) ? null : `columns of ${plugin} is a list of column names`;
  const last = slots.at(-1);
  const columns = panel.columns;
  const fits = isPlainObject(columns) && Object.entries(columns).every(([slot, value]) => (slot === last ? isNames(value) : slots.includes(slot) && typeof value === "string"));
  return fits ? null : `columns of ${plugin} is an object by slot (${slots.join(", ")}), where ${last} is a list of column names and every other slot is one column name`;
}

export function columnProblems(value) {
  if (!isPlainObject(value)) return [];
  if (isPlainObject(value.panels)) return Object.entries(value.panels).flatMap(([id, panel]) => { const problem = columnProblem(panel); return problem ? [`panels.${id}: ${problem}`] : []; });
  return [columnProblem(value)].filter(Boolean);
}

const engineFilter = (entry) => (Array.isArray(entry) && entry.length === 2 ? [...entry, null] : entry);

export function plainFilter(entry) {
  if (!Array.isArray(entry) || entry.length < 3) return entry;
  const [column, op, value] = entry;
  if (value === null) return [column, op];
  return Array.isArray(value) ? [column, op, value.filter((item) => item !== null)] : entry;
}

const convertPanel = (panel, columns, filter) => {
  if (!isPlainObject(panel)) return panel;
  const out = { ...panel };
  if (panel.columns !== undefined) out.columns = columns(panel.columns, slotsOf(panel.plugin));
  if (Array.isArray(panel.filter)) out.filter = panel.filter.map(filter);
  return out;
};

const convertEach = (map, columns, filter) => Object.fromEntries(Object.entries(map).map(([name, panel]) => [name, convertPanel(panel, columns, filter)]));

const convertToken = (token, columns, filter) => {
  if (!isPlainObject(token?.panels)) return token;
  const out = { ...token, panels: convertEach(token.panels, columns, filter) };
  if (isPlainObject(token.derived_tables)) out.derived_tables = convertEach(token.derived_tables, columns, filter);
  return out;
};

export function dropNulls(value) {
  if (Array.isArray(value)) return value.map(dropNulls);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null && item !== undefined).map(([key, item]) => [key, dropNulls(item)]));
}

export const toEngine = (token) => convertToken(token, engineColumns, engineFilter);
export const fromEngine = (token) => dropNulls(convertToken(token, plainColumns, plainFilter));

export function completeToken(token, schemas = new Map()) {
  if (!isPlainObject(token?.panels)) return token;
  const panels = Object.fromEntries(
    Object.entries(token.panels).map(([id, panel]) => {
      const schema = typeof panel.table === "string" ? schemas.get(panel.table) : null;
      const columns = panel.columns ?? (isPlainObject(schema) ? Object.keys(schema) : undefined);
      return [id, { ...RESET_VIEW, ...panel, ...(columns ? { columns } : {}) }];
    }),
  );
  return { ...token, panels };
}

export function normalizePlugin(value, names = []) {
  if (!isPlainObject(value)) return value;
  const byCase = new Map(names.map((name) => [name.toLowerCase(), name]));
  const clean = (panel) => {
    if (!isPlainObject(panel) || typeof panel.plugin !== "string") return panel;
    if (panel.plugin === "") {
      const { plugin, ...rest } = panel;
      return rest;
    }
    const named = byCase.get(panel.plugin.toLowerCase());
    return named && named !== panel.plugin ? { ...panel, plugin: named } : panel;
  };
  if (isPlainObject(value.panels)) return { ...value, panels: Object.fromEntries(Object.entries(value.panels).map(([id, panel]) => [id, clean(panel)])) };
  return clean(value);
}

export function unknownViewKeys(value, known = PANEL_KEYS) {
  if (!isPlainObject(value)) return [];
  const allowed = new Set(known);
  const check = (panel, prefix) => {
    if (!isPlainObject(panel)) return [];
    const wrong = Object.keys(panel).filter((key) => !allowed.has(key)).map((key) => `${prefix}${key}`);
    if ("settings" in panel && typeof panel.settings !== "boolean") wrong.push(`${prefix}settings`);
    return wrong;
  };
  if (isPlainObject(value.panels)) return Object.entries(value.panels).flatMap(([id, panel]) => check(panel, `panels.${id}.`));
  return check(value, "");
}

export const jsonSize = (value) => new TextEncoder().encode(JSON.stringify(value)).length;

export function parseView(text) {
  if (typeof text !== "string" || !text.trim()) return null;
  try {
    const value = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

export function toWorkspace(value, tableName) {
  if (!isPlainObject(value)) return null;
  if (isPlainObject(value.panels)) return value;
  const { settings, version, table, ...panel } = value;
  const token = {
    panels: { [MAIN_PANEL]: { ...panel, table: typeof table === "string" ? table : tableName } },
    layout: { type: "tab-layout", tabs: [MAIN_PANEL], selected: 0 },
  };
  if (settings === true) token.active = MAIN_PANEL;
  return token;
}

export function shownTable(token, definition, tableNames) {
  const panels = isPlainObject(token?.panels) ? token.panels : {};
  const current = (panels[MAIN_PANEL] ?? Object.values(panels)[0])?.table;
  if (tableNames.includes(current)) return current;
  return tableNames.includes(definition?.table) ? definition.table : tableNames[0];
}

export function definitionToken(definition, tableNames) {
  const named = definition?.table;
  const known = typeof named === "string" && tableNames.includes(named);
  const first = known ? named : tableNames[0];
  if (!first) return null;
  const panel = { table: first, title: first };
  if (known || typeof named !== "string") for (const key of VIEW_KEYS) if (definition && definition[key] !== undefined) panel[key] = definition[key];
  const token = { panels: { [MAIN_PANEL]: panel }, layout: { type: "tab-layout", tabs: [MAIN_PANEL], selected: 0 } };
  if (definition?.settings === true) token.active = MAIN_PANEL;
  return token;
}

export function pruneLayout(layout, keep) {
  if (!isPlainObject(layout)) return null;
  if (layout.type === "tab-layout") {
    const tabs = (layout.tabs ?? []).filter((id) => keep.has(id));
    if (!tabs.length) return null;
    return { ...layout, tabs, selected: Math.min(layout.selected ?? 0, tabs.length - 1) };
  }
  if (layout.type === "split-layout") {
    const pairs = (layout.children ?? []).map((child, i) => [pruneLayout(child, keep), layout.sizes?.[i] ?? 1]).filter(([child]) => child);
    if (!pairs.length) return null;
    if (pairs.length === 1) return pairs[0][0];
    const total = pairs.reduce((sum, [, size]) => sum + size, 0);
    return {
      ...layout,
      children: pairs.map(([child]) => child),
      sizes: pairs.map(([, size]) => (total > 0 ? size / total : 1 / pairs.length)),
    };
  }
  return null;
}

export function prune(token, hosted) {
  const valid = new Set(hosted);
  const derived = isPlainObject(token.derived_tables) ? token.derived_tables : {};
  let grew = true;
  while (grew) {
    grew = false;
    for (const [name, definition] of Object.entries(derived)) {
      if (!valid.has(name) && typeof definition?.table === "string" && valid.has(definition.table)) {
        valid.add(name);
        grew = true;
      }
    }
  }
  const panels = {};
  const dropped = [];
  for (const [id, panel] of Object.entries(token.panels ?? {})) {
    if (isPlainObject(panel) && (typeof panel.table !== "string" || valid.has(panel.table))) panels[id] = panel;
    else dropped.push(id);
  }
  const keep = new Set(Object.keys(panels));
  const out = { ...token, panels };
  const layout = pruneLayout(token.layout, keep);
  if (layout) out.layout = layout;
  else delete out.layout;
  const kept = Object.fromEntries(Object.entries(derived).filter(([name]) => valid.has(name)));
  if (token.derived_tables !== undefined) out.derived_tables = kept;
  if (Array.isArray(token.masters)) out.masters = token.masters.filter((id) => keep.has(id));
  if (token.active && !keep.has(token.active)) delete out.active;
  return { token: out, dropped };
}

export function sanitizePanel(panel, schema) {
  if (!isPlainObject(schema)) return { panel, dropped: [] };
  const known = new Set([...Object.keys(schema), ...Object.keys(panel.expressions ?? {}), ...Object.keys(panel.windows ?? {})]);
  const has = (name) => known.has(name);
  const out = { ...panel };
  const dropped = new Set();
  const keepList = (key, test) => {
    if (!Array.isArray(panel[key])) return;
    out[key] = panel[key].filter((entry) => {
      const ok = test(entry);
      if (!ok) dropped.add(key);
      return ok;
    });
  };
  keepList("columns", (name) => name === null || has(name));
  keepList("group_by", has);
  keepList("split_by", has);
  keepList("sort", (entry) => Array.isArray(entry) && has(entry[0]));
  keepList("filter", (entry) => Array.isArray(entry) && has(entry[0]));
  for (const key of ["aggregates", "columns_config"]) {
    if (!isPlainObject(panel[key])) continue;
    out[key] = Object.fromEntries(Object.entries(panel[key]).filter(([name]) => has(name) || !dropped.add(key)));
  }
  return { panel: out, dropped: [...dropped] };
}

export function sanitize(token, schemas) {
  const panels = {};
  const dropped = [];
  for (const [id, panel] of Object.entries(token.panels ?? {})) {
    const result = sanitizePanel(panel, typeof panel.table === "string" ? schemas.get(panel.table) : null);
    panels[id] = result.panel;
    for (const key of result.dropped) dropped.push(`${id}.${key}`);
  }
  return { token: { ...token, panels }, dropped };
}

const SHRINKERS = [
  ["palette", (token) => delete token.palette],
  ["columns_config", (token) => Object.values(token.panels ?? {}).forEach((panel) => delete panel.columns_config)],
  ["plugin_config", (token) => Object.values(token.panels ?? {}).forEach((panel) => delete panel.plugin_config)],
];

export function fit(config, token, limit = MAX_CONFIG_BYTES) {
  const candidate = structuredClone(token);
  const dropped = [];
  const text = () => JSON.stringify(candidate);
  const fits = () => text().length <= MAX_VIEW_CHARS && jsonSize({ ...config, view: text() }) <= limit;
  if (fits()) return { view: text(), dropped };
  for (const [name, shrink] of SHRINKERS) {
    shrink(candidate);
    dropped.push(name);
    if (fits()) return { view: text(), dropped };
  }
  return null;
}

export function describePanels(token) {
  return Object.entries(token?.panels ?? {}).map(([id, panel]) => dropNulls({ id, table: panel.table, plugin: panel.plugin, title: panel.title }));
}
