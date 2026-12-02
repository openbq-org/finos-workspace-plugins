const FORMATS = ["", "int", "none", "percent", "normalized", "normalizedPercent", "compact", "dateToYear"];
const ROLES = ["", "category", "series", "time", "excluded"];
const MAX_COLUMNS = 200;
const TEXT = 100;

function text(value, max = TEXT) {
  return typeof value === "string" ? value.slice(0, max) : undefined;
}

/** The setup saved with a card, kept only where it fits: { [field]: { ... } }. */
export function savedSetup(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const [field, s] of Object.entries(value).slice(0, MAX_COLUMNS)) {
    if (!s || typeof s !== "object" || field.length > 128) continue;
    const entry = {};
    if (text(s.headerName)) entry.headerName = text(s.headerName);
    if (FORMATS.includes(s.formatterFn) && s.formatterFn) entry.formatterFn = s.formatterFn;
    if (Number.isInteger(s.decimalPlaces) && s.decimalPlaces >= 0 && s.decimalPlaces <= 12) entry.decimalPlaces = s.decimalPlaces;
    if (text(s.prefix, 16) !== undefined && s.prefix !== "") entry.prefix = text(s.prefix, 16);
    if (text(s.suffix, 16) !== undefined && s.suffix !== "") entry.suffix = text(s.suffix, 16);
    if (typeof s.greenRed === "boolean") entry.greenRed = s.greenRed;
    if (ROLES.includes(s.chartDataType) && s.chartDataType) entry.chartDataType = s.chartDataType;
    if (typeof s.hide === "boolean") entry.hide = s.hide;
    if (Object.keys(entry).length) out[field] = entry;
  }
  return out;
}

/** The definition with the setup laid over its columnsDefs; a column it does not declare is added. */
export function withColumnSetup(definition, setup) {
  const fields = Object.keys(setup ?? {});
  if (!fields.length) return definition;
  const defs = Array.isArray(definition?.columnsDefs) ? definition.columnsDefs.map((d) => ({ ...d })) : [];
  for (const field of fields) {
    const { greenRed, ...own } = setup[field];
    let def = defs.find((d) => d.field === field);
    if (!def) {
      def = { field };
      defs.push(def);
    }
    Object.assign(def, own);
    if (typeof greenRed === "boolean") {
      const fns = (Array.isArray(def.renderFn) ? def.renderFn : def.renderFn ? [def.renderFn] : []).filter((fn) => fn !== "greenRed");
      if (greenRed) fns.push("greenRed");
      def.renderFn = fns.length > 1 ? fns : fns[0];
      if (def.renderFn === undefined) delete def.renderFn;
    }
  }
  return { ...definition, columnsDefs: defs };
}
