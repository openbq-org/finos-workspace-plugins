import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { composeManifest } from "../schema/compose.mjs";
import { WIDGET_TYPES, configGroups, signatureGroups } from "../schema/definition.mjs";
import { generate } from "../schema/generate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const manifest = composeManifest();
const meta = json("src/plugins.meta.json");
const definitions = Object.fromEntries(manifest.contributes.widgets.map((widget) => [widget.id, widget.handles[0].definition]));

const KEYWORDS = new Set(["title", "description", "default", "examples", "type", "properties", "required", "additionalProperties", "items", "enum", "const", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "pattern", "minItems", "maxItems", "uniqueItems", "oneOf", "anyOf", "$defs", "$ref"]);
const MAX_BYTES = 64 * 1024;
const MAX_DEPTH = 8;

const typesOf = (node) => {
  if (typeof node.type === "string") return [node.type];
  if (Array.isArray(node.type)) return node.type;
  if (node.properties || node.additionalProperties !== undefined) return ["object"];
  if (node.items) return ["array"];
  return [];
};

export function lint(schema) {
  const problems = [];
  if (JSON.stringify(schema).length > MAX_BYTES) return ["larger than 64 KiB"];
  if (!typesOf(schema).includes("object")) return ["the root must be an object schema"];
  const defs = schema.$defs ?? {};
  const check = (node, where, depth) => {
    if (depth > MAX_DEPTH) return void problems.push(`${where}: nested deeper than ${MAX_DEPTH}`);
    if (typeof node !== "object" || node === null || Array.isArray(node)) return void problems.push(`${where}: not a schema`);
    for (const key of Object.keys(node)) if (!KEYWORDS.has(key)) problems.push(`${where}: keyword ${key}`);
    if ("$ref" in node) {
      if (!(typeof node.$ref === "string" && node.$ref.startsWith("#/$defs/") && node.$ref.slice(8) in defs)) problems.push(`${where}: $ref ${node.$ref}`);
      return;
    }
    for (const key of ["oneOf", "anyOf"]) {
      if (!(key in node)) continue;
      node[key].forEach((option, i) => {
        check(option, `${where}/${key}/${i}`, depth + 1);
        if (!("$ref" in option) && !typesOf(option).includes("object")) problems.push(`${where}/${key}/${i}: only closed objects`);
      });
    }
    if ("enum" in node || "const" in node) return;
    const types = typesOf(node);
    if (!types.length && !("oneOf" in node || "anyOf" in node)) problems.push(`${where}: no type`);
    if (types.includes("object")) {
      const properties = node.properties ?? {};
      const extra = node.additionalProperties;
      if (extra && typeof extra === "object") check(extra, `${where}/additionalProperties`, depth + 1);
      else if (extra !== false) problems.push(`${where}: not closed`);
      for (const name of node.required ?? []) if (!(name in properties)) problems.push(`${where}: required ${name} is not declared`);
      for (const [name, child] of Object.entries(properties)) check(child, `${where}/properties/${name}`, depth + 1);
    }
    if (types.includes("array")) {
      if (!Number.isInteger(node.maxItems)) problems.push(`${where}: no maxItems`);
      if (!node.items) problems.push(`${where}: no items`);
      else check(node.items, `${where}/items`, depth + 1);
    }
    if (types.includes("string") && !Number.isInteger(node.maxLength) && node.pattern === undefined) problems.push(`${where}: unbounded string`);
  };
  for (const [name, definition] of Object.entries(defs)) check(definition, `$defs/${name}`, 1);
  check(schema, "", 0);
  return problems;
}

test("the definitions and the skill are what the plugins declare", () => {
  const made = generate();
  assert.equal(readFileSync(join(root, "src/definitions.json"), "utf8"), made.definitions);
  assert.equal(readFileSync(join(root, "src/skills/perspective.md"), "utf8"), made.skill);
});

test("every definition passes the host's rules for a definition, with room to spare", () => {
  for (const [id, definition] of Object.entries(definitions)) {
    assert.deepEqual(lint(definition), [], id);
    assert.ok(JSON.stringify(definition).length < MAX_BYTES * 0.9, `${id} is ${JSON.stringify(definition).length} bytes of ${MAX_BYTES}`);
  }
});

test("the lint refuses what the host refuses", () => {
  assert.notDeepEqual(lint({ type: "object", properties: {} }), []);
  assert.deepEqual(lint({ type: "object", additionalProperties: false, properties: { a: { type: "object", additionalProperties: { type: "string", maxLength: 1 } } } }), []);
  assert.notDeepEqual(lint({ type: "object", additionalProperties: false, properties: { a: { type: "object", additionalProperties: true } } }), []);
  assert.notDeepEqual(lint({ type: "object", additionalProperties: false, properties: { a: { type: "array", items: { type: "string", maxLength: 1 } } } }), []);
  assert.notDeepEqual(lint({ type: "object", additionalProperties: false, properties: { a: { type: "string" } } }), []);
  assert.notDeepEqual(lint({ type: "object", additionalProperties: false, properties: { a: { type: "string", maxLength: 1, format: "uri" } } }), []);
  assert.notDeepEqual(lint({ type: "object", additionalProperties: false, properties: { a: { $ref: "#/$defs/missing" } } }), []);
  assert.deepEqual(lint({ type: "object", additionalProperties: false, properties: { a: { type: "string", maxLength: 1 } } }), []);
});

test("each widget type has one option for each plugin, chosen by the plugin's name", () => {
  const names = meta.map((plugin) => plugin.name);
  assert.equal(new Set(names).size, 18);
  for (const id of Object.keys(WIDGET_TYPES)) {
    const definition = definitions[id];
    assert.deepEqual([...definition.properties.plugin.enum].sort(), [...names].sort(), id);
    assert.deepEqual(definition.oneOf.flatMap((option) => option.properties.plugin.enum).sort(), [...names].sort(), id);
    assert.equal(definition.oneOf.length, signatureGroups(meta).length, id);
    for (const option of definition.oneOf) {
      assert.deepEqual(Object.keys(option.properties).sort(), Object.keys(definition.properties).sort(), `${id} ${option.title}`);
      assert.equal(option.additionalProperties, false);
      const needed = option.properties.plugin.enum.includes("Datagrid") ? [] : ["plugin"];
      assert.deepEqual((option.required ?? []).filter((name) => name === "plugin"), needed, `${id} ${option.title}`);
    }
  }
});

test("an option takes the columns, the modes and the options its plugin declares", () => {
  const optionOf = (name) => definitions.table.oneOf.find((option) => option.properties.plugin.enum.includes(name));
  for (const plugin of meta) {
    const option = optionOf(plugin.name);
    if (plugin.slots.length > 1) {
      const slots = definitions.table.$defs[option.properties.columns.$ref.slice(8)];
      assert.deepEqual(Object.keys(slots.properties), plugin.slots, plugin.name);
      assert.deepEqual(slots.required ?? [], plugin.slots.slice(0, plugin.min_columns), plugin.name);
      assert.deepEqual(Object.values(slots.properties).map((slot) => slot.$ref), [...plugin.slots.slice(0, -1).map(() => "#/$defs/column"), "#/$defs/columns"], plugin.name);
      assert.equal(slots.additionalProperties, false);
    } else assert.equal(option.properties.columns.minItems, plugin.min_columns > 0 ? plugin.min_columns : undefined, plugin.name);
    assert.deepEqual(option.properties.group_rollup_mode.enum, plugin.group_rollup_modes, plugin.name);
    assert.deepEqual(option.properties.split_rollup_mode.enum, plugin.split_rollup_modes, plugin.name);
    const config = definitions.table.$defs[option.properties.plugin_config.$ref.slice(8)];
    assert.deepEqual(Object.keys(config.properties), plugin.options.map((entry) => entry.key), plugin.name);
    assert.equal(config.additionalProperties, false);
    for (const entry of plugin.options) {
      const schema = config.properties[entry.key];
      if (entry.type === "enum") assert.deepEqual(schema.enum, entry.values);
      if (entry.type === "boolean") assert.equal(schema.type, "boolean");
      if (entry.minimum !== undefined) assert.equal(schema.minimum, entry.minimum);
      if (entry.maximum !== undefined) assert.equal(schema.maximum, entry.maximum);
    }
  }
  assert.equal(configGroups(meta).flat().length, 18);
});

test("the charts' rollup modes are what the viewer's plugins say, not what the grid offers", () => {
  const byName = Object.fromEntries(meta.map((plugin) => [plugin.name, plugin]));
  assert.deepEqual(byName.Datagrid.group_rollup_modes, ["rollup", "flat", "total"]);
  assert.deepEqual(byName.Summary.group_rollup_modes, ["total"]);
  for (const plugin of meta.filter((entry) => entry.category.endsWith("Charts"))) assert.deepEqual(plugin.group_rollup_modes, ["flat"], plugin.name);
});

test("the skill tells the agent every plugin's slots and options", () => {
  const skill = readFileSync(join(root, "src/skills/perspective.md"), "utf8");
  for (const plugin of meta) {
    assert.ok(skill.includes(`\`${plugin.name}\``), plugin.name);
    for (const slot of plugin.slots) assert.ok(skill.includes(slot), `${plugin.name}: ${slot}`);
    for (const entry of plugin.options) assert.ok(skill.includes(`\`${entry.key}\``), `${plugin.name}: ${entry.key}`);
  }
  assert.ok(Buffer.byteLength(skill) <= 32 * 1024);
});

test("the artifact's data schema passes the host's rules, with the view of a definition", () => {
  const data = manifest.contributes.widgets.find((widget) => widget.artifact).artifact.data;
  assert.deepEqual(lint(data), []);
  assert.ok(JSON.stringify(data).length < MAX_BYTES * 0.9, `${JSON.stringify(data).length} bytes of ${MAX_BYTES}`);
  assert.equal(data.properties.view.oneOf.length, signatureGroups(meta, { pluginConfig: false }).length);
  assert.equal(data.properties.view.properties.plugin_config, undefined);
});

test("the manifest as the build writes it fits the host's limit with room to spare", () => {
  const size = Buffer.byteLength(JSON.stringify({ ...manifest, version: "1.0.0", checksum: "sha256-" + "x".repeat(43) }));
  assert.ok(size < 256 * 1024 * 0.75, `${size} bytes of ${256 * 1024}`);
});
