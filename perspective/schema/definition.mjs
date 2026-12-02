export const WIDGET_TYPES = {
  table: "perspective",
  streaming: "perspective-streaming",
  virtual: "perspective-virtual",
  websocket: "perspective-websocket",
};

export const MAX_COLUMNS = 200;
export const MAX_NAMES = 20;
const DATAGRID = "Datagrid";

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const COLUMN = { type: "string", maxLength: 256 };
export const slotted = (plugin) => plugin.slots.length > 1;
const slotsName = (plugin) => `slots_${slug(plugin.slots.join(" "))}`;

function slotsSchema(plugin) {
  const last = plugin.slots.at(-1);
  return {
    type: "object",
    additionalProperties: false,
    ...(plugin.min_columns > 0 ? { required: plugin.slots.slice(0, plugin.min_columns) } : {}),
    properties: Object.fromEntries(plugin.slots.map((slot) => [slot, { $ref: `#/$defs/${slot === last ? "columns" : "column"}` }])),
  };
}

function namesSchema(base) {
  return { type: "array", maxItems: MAX_NAMES, items: base.name, description: "Names of columns." };
}

function optionSchema(option) {
  const note = option.default === undefined ? {} : { default: option.default };
  if (option.type === "boolean") return { type: "boolean", ...note };
  if (option.type === "enum") return { type: "string", enum: option.values, ...note };
  if (option.type === "string") return { type: "string", maxLength: 256, ...note };
  return {
    type: option.type,
    ...(option.minimum === undefined ? {} : { minimum: option.minimum }),
    ...(option.maximum === undefined ? {} : { maximum: option.maximum }),
    ...note,
  };
}

export function signatureGroups(meta, { pluginConfig = true } = {}) {
  const groups = new Map();
  for (const plugin of meta) {
    const key = JSON.stringify([plugin.min_columns, Math.min(plugin.max_columns ?? MAX_COLUMNS, MAX_COLUMNS), slotted(plugin) ? plugin.slots : false, plugin.group_rollup_modes, plugin.split_rollup_modes, pluginConfig ? plugin.options : null]);
    groups.set(key, [...(groups.get(key) ?? []), plugin]);
  }
  return [...groups.values()];
}

export function configGroups(meta) {
  const groups = new Map();
  for (const plugin of meta) {
    const key = JSON.stringify(plugin.options);
    groups.set(key, [...(groups.get(key) ?? []), plugin]);
  }
  return [...groups.values()];
}

function configSchema(group) {
  return {
    type: "object",
    additionalProperties: false,
    description: `The options of ${group.map((plugin) => plugin.name).join(", ")}.`,
    properties: Object.fromEntries(group[0].options.map((option) => [option.key, optionSchema(option)])),
  };
}

function describeGroup(group) {
  const text = group.map((plugin) => {
    const parts = [plugin.slots.length && !slotted(plugin) ? `columns ${plugin.slots.join(", ")}` : null, plugin.group_by_role ? `group_by is the ${plugin.group_by_role}` : null, plugin.split_by_role ? `split_by is the ${plugin.split_by_role}` : null].filter(Boolean);
    return `${plugin.name}: ${parts.join("; ") || "no roles"}`;
  });
  const first = group[0];
  const least = first.min_columns > 0 ? ` At least ${first.min_columns} column${first.min_columns > 1 ? "s" : ""}.` : "";
  return `${text.join(". ")}.${least}`;
}

export function buildDefinition(widgetId, meta, base) {
  const typeId = WIDGET_TYPES[widgetId];
  return buildView(meta, base, base.types[typeId], base.required[typeId] ?? [], base.descriptions[widgetId]);
}

export function buildView(meta, base, typeProperties, required, description, { pluginConfig = true } = {}) {
  const ref = (name) => ({ $ref: `#/$defs/${name}` });
  const defs = { names: namesSchema(base), column: COLUMN, columns: { type: "array", maxItems: MAX_COLUMNS, items: COLUMN } };
  for (const plugin of meta.filter(slotted)) defs[slotsName(plugin)] = slotsSchema(plugin);
  for (const [key, schema] of Object.entries(base.view)) defs[key] = schema;
  for (const [key, schema] of Object.entries(typeProperties)) defs[`type_${key}`] = schema;
  const shared = {
    ...Object.fromEntries(Object.keys(base.view).map((key) => [key, ref(key)])),
    ...Object.fromEntries(Object.keys(typeProperties).map((key) => [key, ref(`type_${key}`)])),
  };
  const options = signatureGroups(meta, { pluginConfig }).map((group) => {
    const first = group[0];
    const plugins = group.map((plugin) => plugin.name);
    const config = `config_${slug(first.name)}`;
    if (pluginConfig) defs[config] = configSchema(group);
    const grid = plugins.includes(DATAGRID);
    return {
      type: "object",
      additionalProperties: false,
      title: plugins.join(", "),
      description: describeGroup(group),
      required: [...(grid ? [] : ["plugin"]), ...required],
      properties: {
        plugin: { type: "string", enum: plugins },
        columns: slotted(first)
          ? ref(slotsName(first))
          : {
              type: "array",
              ...(first.min_columns > 0 ? { minItems: first.min_columns } : {}),
              maxItems: Math.min(first.max_columns ?? MAX_COLUMNS, MAX_COLUMNS),
              items: COLUMN,
            },
        group_by: ref("names"),
        split_by: ref("names"),
        group_rollup_mode: { type: "string", enum: first.group_rollup_modes },
        split_rollup_mode: { type: "string", enum: first.split_rollup_modes },
        ...(pluginConfig ? { plugin_config: ref(config) } : {}),
        ...shared,
      },
    };
  });
  for (const option of options) if (!option.required.length) delete option.required;
  const union = (key) => [...new Set(meta.flatMap((plugin) => plugin[key]))];
  return {
    type: "object",
    additionalProperties: false,
    description,
    ...(required.length ? { required } : {}),
    properties: {
      plugin: { type: "string", enum: meta.map((plugin) => plugin.name), description: "The visualization, by the name the viewer shows. Each plugin takes its own columns, rollup modes and plugin_config, which the options below describe." },
      columns: { anyOf: [ref("columns"), ...[...new Set(meta.filter(slotted).map(slotsName))].map(ref)], description: "The columns: a list for the grid, Summary and a chart with one slot. For a chart with several slots, an object by slot name, where the last slot takes a list of columns, every other slot takes one column, and a slot that is left out stays empty." },
      group_by: ref("names"),
      split_by: ref("names"),
      group_rollup_mode: { type: "string", enum: union("group_rollup_modes") },
      split_rollup_mode: { type: "string", enum: union("split_rollup_modes") },
      ...(pluginConfig ? { plugin_config: { anyOf: Object.keys(defs).filter((name) => name.startsWith("config_")).map(ref), description: "The options of the plugin, as one flat object." } } : {}),
      ...shared,
    },
    $defs: Object.fromEntries(Object.entries(defs).sort(([a], [b]) => a.localeCompare(b))),
    oneOf: options,
  };
}

export const ARTIFACT_VIEW = "artifact_view";

export function buildDefinitions(meta, base) {
  const widgets = Object.fromEntries(Object.keys(WIDGET_TYPES).map((widgetId) => [widgetId, buildDefinition(widgetId, meta, base)]));
  return { ...widgets, [ARTIFACT_VIEW]: buildView(meta, base, { table: { type: "string", maxLength: 64, description: "The table the view shows." } }, [], base.descriptions[ARTIFACT_VIEW], { pluginConfig: false }) };
}

export function chartSection(meta) {
  const row = (plugin) => {
    const columns = slotted(plugin)
      ? `object: ${plugin.slots.map((slot, i) => `\`${slot}\`${i < plugin.min_columns ? " (required)" : ""}${i === plugin.slots.length - 1 ? " (a list)" : ""}`).join(", ")}`
      : `list of ${plugin.slots[0]}${plugin.min_columns > 1 ? ` (at least ${plugin.min_columns})` : ""}`;
    const modes = `group \`${plugin.group_rollup_modes.join("`, `")}\`; split \`${plugin.split_rollup_modes.join("`, `")}\``;
    return `| \`${plugin.name}\` | ${plugin.group_by_role ?? "none"} | ${plugin.split_by_role ?? "none"} | ${columns} | ${modes} |`;
  };
  const describe = (option) => {
    if (option.type === "boolean") return `\`${option.key}\` (true or false${option.default === undefined ? "" : `, ${option.default}`})`;
    if (option.type === "enum") return `\`${option.key}\` (${option.values.join(" | ")}${option.default === undefined ? "" : `; ${option.default}`})`;
    if (option.type === "string") return `\`${option.key}\` (text${option.default === undefined ? "" : `; ${option.default}`})`;
    const range = option.minimum === undefined && option.maximum === undefined ? "" : `${option.minimum ?? ""}–${option.maximum ?? ""}`;
    return `\`${option.key}\` (${[range, option.default === undefined ? "" : `${range ? "; " : ""}${option.default}`].join("")})`;
  };
  const groups = configGroups(meta).map((group) => `- ${group.map((plugin) => `\`${plugin.name}\``).join(", ")}: ${group[0].options.map(describe).join(", ")}.`);
  return [
    "### Roles of the columns in a chart",
    "",
    "`group_by` and `split_by` have roles that depend on the chart. `columns` is a list for the grid, `Summary` and a chart with one slot. For a chart with several slots it is an object by slot name, such as `{\"X Axis\": \"price\", \"Y Axis\": \"quantity\", \"Size\": \"notional\"}`: the last slot, `Tooltip`, takes a list of columns, every other slot takes one column, and a slot that is left out stays empty. A chart accepts only the rollup modes in the last column, and `plugin_config` only the options below, each with its range and default.",
    "",
    "| Chart | `group_by` | `split_by` | `columns` | Rollup modes |",
    "|---|---|---|---|---|",
    ...meta.map(row),
    "",
    "The map charts draw OpenStreetMap or VersaTiles tiles behind the points, and show the points on a blank background when the administrator has removed those hosts.",
    "",
    "### Options of a plugin",
    "",
    "`plugin_config` is a flat object of the options of the chart that the view uses. A key that the chart does not have is refused.",
    "",
    ...groups,
    "",
  ].join("\n");
}

export function applySkill(text, meta) {
  const start = text.indexOf("### Roles of the columns in a chart");
  const end = text.indexOf("### Examples");
  if (start < 0 || end < start) throw new Error("The skill has no section for the roles of the columns.");
  return `${text.slice(0, start)}${chartSection(meta)}${text.slice(end)}`;
}
