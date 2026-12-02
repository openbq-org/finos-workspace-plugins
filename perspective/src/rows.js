export const DEFAULT_TABLE = "data";
export const COLUMN_TYPES = ["integer", "float", "boolean", "date", "datetime", "string"];
export const TABLE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,63}$/;
export const MAX_FLATTEN_DEPTH = 4;
export const JOIN_TYPES = ["inner", "left", "outer"];

const I32_MIN = -2147483648;
const I32_MAX = 2147483647;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const ENTRY_KEYS = new Set(["rows", "schema", "index", "limit"]);
const MULTI_KEYS = new Set(["tables", "joins"]);

export const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function flattenRow(row, depth = 0, prefix = "", out = {}) {
  for (const [key, value] of Object.entries(row)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value === undefined || value === null) out[name] = null;
    else if (Array.isArray(value)) out[name] = JSON.stringify(value);
    else if (isPlainObject(value)) {
      if (depth + 1 >= MAX_FLATTEN_DEPTH) out[name] = JSON.stringify(value);
      else flattenRow(value, depth + 1, name, out);
    } else out[name] = value;
  }
  return out;
}

function recordsOfColumns(columns) {
  const names = Object.keys(columns);
  if (!names.length || !names.every((name) => Array.isArray(columns[name]))) return null;
  const length = columns[names[0]].length;
  if (!names.every((name) => columns[name].length === length)) return null;
  return Array.from({ length }, (_, i) => Object.fromEntries(names.map((name) => [name, columns[name][i]])));
}

function recordsOfSplit(value) {
  if (!Array.isArray(value.columns) || !Array.isArray(value.data)) return null;
  if (!value.columns.every((name) => typeof name === "string") || !value.data.every(Array.isArray)) return null;
  return value.data.map((cells) => Object.fromEntries(value.columns.map((name, i) => [name, cells[i]])));
}

export function recordsOf(value) {
  let records = null;
  if (Array.isArray(value)) records = value.every(isPlainObject) ? value : null;
  else if (isPlainObject(value)) records = recordsOfSplit(value) ?? recordsOfColumns(value);
  return records && records.map((row) => flattenRow(row));
}

export function kindOf(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return Number.isInteger(value) && value >= I32_MIN && value <= I32_MAX ? "integer" : "float";
  }
  if (typeof value === "string") {
    if (DATETIME_RE.test(value)) return "datetime";
    if (DATE_RE.test(value)) return "date";
    return "string";
  }
  return "string";
}

export function typeOfKinds(kinds) {
  if (kinds.size === 0) return "string";
  if (kinds.size === 1) return [...kinds][0];
  if (kinds.size === 2 && kinds.has("integer") && kinds.has("float")) return "float";
  if (kinds.size === 2 && kinds.has("date") && kinds.has("datetime")) return "datetime";
  return "string";
}

export function inferSchema(rows, overrides = {}) {
  const kinds = new Map();
  for (const row of rows) {
    for (const [column, value] of Object.entries(row)) {
      if (!kinds.has(column)) kinds.set(column, new Set());
      const kind = kindOf(value);
      if (kind) kinds.get(column).add(kind);
    }
  }
  const schema = {};
  for (const [column, seen] of kinds) schema[column] = typeOfKinds(seen);
  for (const [column, type] of Object.entries(overrides)) if (COLUMN_TYPES.includes(type)) schema[column] = type;
  return schema;
}

export function sameSchema(a, b) {
  const left = Object.keys(a);
  return left.length === Object.keys(b).length && left.every((column) => a[column] === b[column]);
}

export function sameIndex(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function tableOptions(entry, fallback) {
  const index = entry.index ?? fallback?.index;
  const limit = entry.limit ?? fallback?.limit;
  const schema = { ...(isPlainObject(fallback?.schema) ? fallback.schema : {}), ...(isPlainObject(entry.schema) ? entry.schema : {}) };
  return { schema, index, limit };
}

function entryOf(value) {
  if (isPlainObject(value) && "rows" in value && Object.keys(value).every((key) => ENTRY_KEYS.has(key))) {
    const rows = recordsOf(value.rows);
    return rows ? { rows, schema: value.schema, index: value.index, limit: value.limit } : null;
  }
  const rows = recordsOf(value);
  return rows ? { rows } : null;
}

function isMulti(value) {
  return isPlainObject(value) && isPlainObject(value.tables) && Object.keys(value).every((key) => MULTI_KEYS.has(key));
}

export function validateJoins(joins, tables) {
  const known = new Map(tables);
  const out = [];
  for (const join of joins) {
    if (!isPlainObject(join)) return { error: "A join must be an object." };
    const { name, left, right, on } = join;
    if (typeof name !== "string" || !TABLE_NAME.test(name)) return { error: `A join needs a name of letters, digits, space, dot, dash and underscore.` };
    if (known.has(name)) return { error: `The join name "${name}" is already a table or a join.` };
    for (const side of [left, right]) if (!known.has(side)) return { error: `The join "${name}" reads "${side}", which is not a table or an earlier join.` };
    if (typeof on !== "string") return { error: `The join "${name}" needs the key column "on".` };
    const rightOn = typeof join.right_on === "string" ? join.right_on : on;
    if (!(on in known.get(left))) return { error: `The join "${name}": "${left}" has no column "${on}".` };
    if (!(rightOn in known.get(right))) return { error: `The join "${name}": "${right}" has no column "${rightOn}".` };
    const type = join.join_type ?? "inner";
    if (!JOIN_TYPES.includes(type)) return { error: `The join "${name}" has the join_type "${type}".` };
    const result = { ...known.get(left) };
    for (const [column, columnType] of Object.entries(known.get(right))) if (column !== rightOn && !(column in result)) result[column] = columnType;
    known.set(name, result);
    out.push({ name, left, right, on, right_on: rightOn === on ? undefined : rightOn, join_type: type });
  }
  return { joins: out, schemas: known };
}

const ARTIFACT_KEYS = new Set(["title", "rows", "schema", "index", "limit", "tables", "joins", "view"]);

export function splitArtifact(data) {
  if (!isPlainObject(data)) return { data, view: null };
  const keys = Object.keys(data);
  const wrapped = keys.some((key) => key === "view" || key === "title") && keys.every((key) => ARTIFACT_KEYS.has(key));
  if (!wrapped) return { data, view: null };
  const { view, title, ...rest } = data;
  const own = isPlainObject(view) ? { ...view } : {};
  if (typeof title === "string" && own.title === undefined) own.title = title;
  return { data: rest, view: Object.keys(own).length ? own : null };
}

export function parseData(data, definition = {}) {
  const defined = isPlainObject(definition.tables) ? definition.tables : {};
  const entries = new Map();
  let joins = Array.isArray(definition.joins) ? definition.joins : [];
  if (data === null || data === undefined) return { tables: new Map(), joins: [], empty: true };
  if (isMulti(data)) {
    for (const [name, value] of Object.entries(data.tables)) {
      if (!TABLE_NAME.test(name)) return { error: `"${name}" is not a table name.` };
      const entry = entryOf(value);
      if (!entry) return { error: `The table "${name}" has no rows.` };
      entries.set(name, entry);
    }
    if (Array.isArray(data.joins)) joins = [...joins.filter((own) => !data.joins.some((given) => given?.name === own?.name)), ...data.joins];
  } else {
    const entry = entryOf(data);
    if (!entry) return { error: "The endpoint did not return rows." };
    entries.set(DEFAULT_TABLE, entry);
  }
  const tables = new Map();
  for (const [name, entry] of entries) {
    const own = defined[name] ?? (name === DEFAULT_TABLE && entries.size === 1 ? definition : undefined);
    const { schema: declared, index, limit } = tableOptions(entry, own);
    if (index !== undefined && limit !== undefined) return { error: `The table "${name}" has both an index and a limit; Perspective takes one.` };
    tables.set(name, { rows: entry.rows, schema: inferSchema(entry.rows, declared), index, limit });
  }
  const checked = validateJoins(joins, [...tables].map(([name, table]) => [name, table.schema]));
  if (checked.error) return { error: checked.error };
  return { tables, joins: checked.joins, schemas: checked.schemas };
}

export function isRowsView(widgetId, data, definition) {
  if (!Array.isArray(data)) return false;
  if (widgetId === "virtual" || widgetId === "websocket") return true;
  const named = definition?.table;
  return typeof named === "string" && named !== DEFAULT_TABLE;
}

export function tableCreateOptions(name, { index, limit }) {
  return {
    name,
    ...(index !== undefined ? { index } : {}),
    ...(limit !== undefined ? { limit } : {}),
    list_flatten: "stringify",
    struct_flatten: "pivot",
  };
}
