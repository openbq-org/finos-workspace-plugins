const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];
const SIDES = ["left", "center", "right"];

const whole = (...values) => values.every((value) => value === undefined || Number.isInteger(value));

function option(field) {
  const base = { key: field.key };
  if (field.kind === "Bool") return { ...base, type: "boolean", default: field.default };
  if (field.kind === "Enum") return { ...base, type: "enum", values: field.variants.map((variant) => variant.value), default: field.default };
  if (field.kind === "Alignment") return { ...base, type: "enum", values: field.corners ? CORNERS : SIDES, default: field.default };
  if (field.kind === "Number") {
    return { ...base, type: whole(field.default, field.min, field.max, field.step) ? "integer" : "number", default: field.default, minimum: field.min, maximum: field.max };
  }
  throw new Error(`The plugin config field ${field.key} has the kind ${field.kind}, which the schema does not know.`);
}

function flatten(fields) {
  const out = [];
  for (const field of fields) {
    if (field.kind === "Group") out.push(...flatten(field.fields));
    else if (field.kind === "Font") {
      out.push({ key: field.key, type: "string", default: field.default });
      if (field.size) out.push(option({ kind: "Number", ...field.size }));
      if (field.bold) out.push({ key: field.bold.key, type: "boolean", default: field.bold.default });
      if (field.italic) out.push({ key: field.italic.key, type: "boolean", default: field.italic.default });
    } else out.push(option(field));
  }
  return out;
}

export function normalize(plugins) {
  return plugins.map(({ static: s, config }) => ({
    name: s.name,
    category: s.category,
    slots: s.config_column_names,
    min_columns: s.min_config_columns ?? 0,
    max_columns: s.max_columns ?? null,
    group_by_role: s.group_by_role ?? null,
    split_by_role: s.split_by_role ?? null,
    group_rollup_modes: s.group_rollup_modes,
    split_rollup_modes: s.split_rollup_modes,
    options: flatten(config?.fields ?? []).map((entry) => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined))),
  }));
}
