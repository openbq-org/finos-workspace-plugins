import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import "./dom.mjs";
import { WIDGETS } from "../src/entry.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "src/plugin.json"), "utf8"));
const widgets = manifest.contributes.widgets;

test("the six widget types, each drawn by its own module", () => {
  assert.deepEqual(widgets.map((w) => [w.id, w.handles.map((h) => h.type)]), [
    ["table", ["aggrid-table"]],
    ["ssrm", ["aggrid-ssrm"]],
    ["infinite", ["aggrid-infinite"]],
    ["streaming", ["aggrid-streaming"]],
    ["file", ["aggrid-file"]],
    ["sql", ["aggrid-sql"]],
  ]);
  assert.equal(widgets.find((w) => w.id === "file").standalone, true, "a file widget needs no backend");
  assert.deepEqual(Object.keys(WIDGETS).sort(), widgets.map((w) => w.id).sort());
});

test("every widget reads its meta and data, writes params, and has a theme setting", () => {
  for (const widget of widgets) {
    assert.equal(widget.model.traits.meta.bind, "meta");
    assert.equal(widget.model.traits.params.access, "readwrite", widget.id);
    assert.ok(widget.permissions.includes("core:data:read"), widget.id);
    assert.ok(widget.permissions.includes("core:params:write"), widget.id);
    assert.deepEqual(widget.settings.schema.properties.theme.enum, ["balham", "quartz", "alpine", "material", "compact"]);
  }
  assert.equal(manifest.adminSettings.defaults.theme, "balham");
  for (const id of ["ssrm", "streaming"]) assert.ok(widgets.find((w) => w.id === id).permissions.includes("core:data:stream"));
  assert.ok(widgets.every((w) => w.permissions.includes("core:data:query")));
});

test("every widget whose type takes a definition reads it", () => {
  for (const widget of widgets.filter((w) => w.handles.some((h) => h.definition))) {
    assert.ok(Object.values(widget.model.traits).some((t) => t.bind === "definition" && t.access === "read"), widget.id);
  }
});

const definitionOf = (id) => widgets.find((w) => w.id === id).handles[0].definition;
const TABLE_KEYS = ["enableCharts", "showAll", "transpose", "enableAdvanced", "formatterFn", "wsRowIdColumn", "wsRowIdColumns", "chartView", "columnsDefs", "enableCellExpressions", "columnState", "filterModel", "emptyValue", "enableFormulas"];

test("each widget type's widgets.json definition offers exactly the keys its module reads", () => {
  const keys = (id) => Object.keys(definitionOf(id).properties);
  assert.deepEqual(keys("table"), TABLE_KEYS);
  assert.deepEqual(keys("streaming"), [...TABLE_KEYS, "maxStreamRows", "streamNewestFirst"]);
  assert.deepEqual(keys("file"), [...TABLE_KEYS, "dataKey", "sheet"]);
  assert.deepEqual(keys("ssrm"), ["table", "pageSize", "wsRowIdColumn", "wsRowIdColumns", "enableCharts", "chartView", "columnsDefs", "enableCellExpressions"]);
  assert.deepEqual(keys("infinite"), ["showAll", "formatterFn", "wsRowIdColumn", "wsRowIdColumns", "columnsDefs", "enableCellExpressions", "emptyValue", "blockSize", "maxBlocksInCache", "requestParams", "rowsKey", "totalKey"]);
  assert.deepEqual(keys("sql"), ["serverSide", "pageSize", "columnsDefs"]);
});

test("every widget type's definition describes every property, so widgets.json is written from the schema alone", () => {
  for (const widget of widgets) {
    const definition = widget.handles[0].definition;
    assert.ok(definition.description, `${widget.id}: the definition`);
    const missing = [];
    const walk = (node, path) => {
      if (!node || typeof node !== "object") return;
      for (const [key, value] of Object.entries(node.properties ?? {})) {
        if (!value.description) missing.push(path + key);
        walk(value, `${path}${key}.`);
      }
      if (node.items && typeof node.items === "object") walk(node.items, `${path}[].`);
      if (node.additionalProperties && typeof node.additionalProperties === "object") walk(node.additionalProperties, `${path}*.`);
    };
    walk(definition, "");
    for (const [name, def] of Object.entries(definition.$defs ?? {})) walk(def, `$defs.${name}.`);
    assert.deepEqual(missing, [], widget.id);
  }
});

test("the table, streaming and file types share one set of definitions, and the infinite type's columns leave out grouping and change flashes", () => {
  const table = definitionOf("table");
  for (const id of ["streaming", "file"]) assert.deepEqual(definitionOf(id).$defs, table.$defs, id);
  assert.deepEqual(definitionOf("ssrm").$defs.chartView, table.$defs.chartView);
  const infinite = definitionOf("infinite").$defs;
  for (const name of ["pointStyle", "sparklineOptions", "sparkline", "colorRule", "renderFnParams"]) assert.deepEqual(infinite[name], table.$defs[name], name);
  const columns = (defs) => Object.keys(defs.column.properties);
  assert.deepEqual(columns(table.$defs).filter((k) => !columns(infinite).includes(k)), ["enableCellChangeWs", "rowGroup", "rowGroupIndex", "pivot", "aggFunc"]);
  assert.ok(!infinite.column.properties.renderFn.items.enum.includes("showCellChange"));
});

test("every skill is a markdown file under src/skills, and the artifact has a closed schema", () => {
  for (const skill of manifest.contributes.skills) {
    assert.match(skill.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(existsSync(join(root, "src", skill.file)), skill.file);
  }
  const artifacts = widgets.filter((w) => w.artifact);
  assert.deepEqual(artifacts.map((w) => w.id), ["table"]);
  assert.equal(artifacts[0].artifact.data.additionalProperties, false);
});

test("the grid widgets have the card's Chart toggle and menu items, and the SQL widget creates a static table", () => {
  const icons = new Set(["chart", "columns", "download", "filter", "refresh", "sliders", "table", "upload"]);
  for (const widget of widgets) {
    const actions = widget.actions ?? [];
    const placed = (placement) => actions.some((a) => a.placement === placement);
    assert.equal(placed("navbar"), widget.permissions.includes("core:ui:button"), widget.id);
    assert.equal(placed("menu"), widget.permissions.includes("core:ui:menu"), widget.id);
    for (const action of actions) {
      assert.ok(icons.has(action.icon) || existsSync(join(root, "src", action.icon)), action.icon);
      if (action.toggles) {
        assert.equal(action.placement, "navbar", "the host shows a toggle only as a header button");
        assert.equal(widget.settings.schema.properties[action.toggles].type, "boolean");
      }
    }
  }
  assert.deepEqual(widgets.find((w) => w.id === "file").actions.map((a) => a.id), [
    "chart", "open-file", "autosize", "clear-filters", "reset-columns", "transpose", "add-file-table",
  ]);
  for (const id of ["table", "ssrm", "infinite", "streaming"]) {
    assert.deepEqual(widgets.find((w) => w.id === id).actions.map((a) => [a.id, a.placement, a.toggles ?? null]), [
      ...(id === "infinite" ? [] : [["chart", "navbar", "chart"]]),
      ...(id === "table" ? [["download-chart", "navbar", null]] : []),
      ["autosize", "menu", null],
      ["clear-filters", "menu", null],
      ["reset-columns", "menu", null],
      ...(["table", "streaming"].includes(id) ? [["transpose", "menu", null]] : []),
      ...(id === "table" ? [["add-chart-widget", "menu", null]] : []),
    ]);
  }
  assert.ok(widgets.find((w) => w.id === "table").permissions.includes("core:download:save"));
  for (const widget of widgets) assert.ok(widget.actions.filter((a) => a.placement === "navbar").length <= 3, `${widget.id} has at most three card buttons`);
  const sql = widgets.find((w) => w.id === "sql");
  assert.deepEqual(sql.actions.map((a) => [a.id, a.placement, a.toggles ?? null]), [["chart", "navbar", "chart"], ["freeze", "navbar", null], ["tables", "menu", null]]);
  for (const widget of widgets.filter((w) => w.actions.some((a) => a.toggles))) {
    assert.ok(widget.permissions.includes("core:config:write"), `${widget.id} turns its Chart setting on and off`);
    assert.equal(widget.model.traits.config.access, "readwrite", widget.id);
  }
  assert.ok(sql.permissions.includes("core:dashboard:add-widget"));
  assert.ok(widgets.find((w) => w.id === "table").permissions.includes("core:dashboard:add-widget"), "the table adds its chart as a widget");
  assert.ok(widgets.find((w) => w.id === "table").artifact);
});

test("the table configuration takes row groups, pivot and aggregation per column, and a starting layout", () => {
  for (const id of ["table", "streaming"]) {
    const definition = widgets.find((w) => w.id === id).handles[0].definition;
    const column = definition.$defs.column.properties;
    assert.equal(column.rowGroup.type, "boolean");
    assert.equal(column.pivot.type, "boolean");
    assert.deepEqual(column.aggFunc.enum, ["sum", "min", "max", "count", "avg", "first", "last"]);
    assert.equal(definition.properties.columnState.properties.default.$ref, "#/$defs/gridPreset");
    assert.equal(definition.properties.filterModel.$ref, "#/$defs/filterModel");
    assert.equal(definition.$defs.gridPreset.additionalProperties, false);
  }
});

/* Workspace's discovery lints each definition: closed objects (or typed maps), arrays with maxItems,
   strings with maxLength, an enum or a pattern, only known keywords, at most 8 levels deep and 64 KiB.
   The same rules here, so a version that Workspace would block fails before it is built. */
const KEYWORDS = new Set(["title", "description", "default", "examples", "type", "properties", "required", "additionalProperties", "items", "enum", "const", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "pattern", "minItems", "maxItems", "uniqueItems", "oneOf", "anyOf", "$defs", "$ref"]);

function typesOf(node) {
  if (typeof node.type === "string") return new Set([node.type]);
  if (Array.isArray(node.type)) return new Set(node.type);
  if (node.properties || node.additionalProperties) return new Set(["object"]);
  if (node.items) return new Set(["array"]);
  return new Set();
}

function lintFragment(schema) {
  const problems = [];
  if (JSON.stringify(schema).length > 64 * 1024) problems.push("larger than 64 KiB");
  const defs = schema.$defs ?? {};
  const check = (node, where, depth) => {
    if (depth > 8) return problems.push(`${where}: deeper than 8`);
    for (const key of Object.keys(node)) if (!KEYWORDS.has(key)) problems.push(`${where}: keyword ${key}`);
    if (node.$ref) {
      if (!node.$ref.startsWith("#/$defs/") || !Object.hasOwn(defs, node.$ref.slice(8))) problems.push(`${where}: $ref ${node.$ref}`);
      return;
    }
    for (const key of ["oneOf", "anyOf"]) {
      (node[key] ?? []).forEach((option, i) => {
        check(option, `${where}/${key}/${i}`, depth + 1);
        if (!typesOf(option).has("object") && !option.$ref) problems.push(`${where}/${key}/${i}: ${key} over something other than a closed object`);
      });
    }
    if (node.enum || node.const !== undefined) return;
    const types = typesOf(node);
    if (!types.size && !node.oneOf && !node.anyOf) problems.push(`${where}: no type`);
    if (types.has("object")) {
      if (node.additionalProperties !== false) {
        if (node.additionalProperties && typeof node.additionalProperties === "object") check(node.additionalProperties, `${where}/additionalProperties`, depth + 1);
        else problems.push(`${where}: not closed`);
      }
      if ((node.required ?? []).some((name) => !Object.hasOwn(node.properties ?? {}, name))) problems.push(`${where}: required names a property it does not declare`);
      for (const [name, child] of Object.entries(node.properties ?? {})) check(child, `${where}/properties/${name}`, depth + 1);
    }
    if (types.has("array")) {
      if (!Number.isInteger(node.maxItems)) problems.push(`${where}: array without maxItems`);
      if (node.items) check(node.items, `${where}/items`, depth + 1);
      else problems.push(`${where}: array without items`);
    }
    if (types.has("string") && !Number.isInteger(node.maxLength) && node.pattern === undefined) problems.push(`${where}: string without maxLength`);
  };
  for (const [name, def] of Object.entries(defs)) check(def, `/$defs/${name}`, 1);
  check(schema, "", 0);
  return problems;
}

function deepestCheck(schema) {
  const defs = schema.$defs ?? {};
  const visit = (node, depth) => {
    if (!node || typeof node !== "object") return depth;
    if (typeof node.$ref === "string") return visit(defs[node.$ref.replace(/^#\/\$defs\//, "")], depth + 1);
    const children = [
      ...["oneOf", "anyOf"].flatMap((key) => node[key] ?? []),
      ...(node.items && typeof node.items === "object" ? [node.items] : []),
      ...Object.values(node.properties ?? {}),
      ...(node.additionalProperties && typeof node.additionalProperties === "object" ? [node.additionalProperties] : []),
    ];
    return children.reduce((deepest, child) => Math.max(deepest, visit(child, depth + 1)), depth);
  };
  return visit(schema, 0);
}

test("Workspace's card validator reaches every value of every definition within its 16 levels", () => {
  for (const widget of widgets) {
    for (const handle of widget.handles) if (handle.definition) assert.ok(deepestCheck(handle.definition) <= 16, `${widget.id}: ${deepestCheck(handle.definition)} levels`);
  }
});

test("every definition and artifact schema passes Workspace's fragment rules", () => {
  for (const widget of widgets) {
    for (const handle of widget.handles) if (handle.definition) assert.deepEqual(lintFragment(handle.definition), [], `${widget.id} definition`);
    if (widget.artifact) {
      assert.deepEqual(lintFragment(widget.artifact.data), [], `${widget.id} artifact`);
      assert.ok(widget.artifact.description.length <= 300, `${widget.id} artifact description is at most 300 characters`);
    }
  }
});

test("every icon the manifest names under assets/ is copied into the package", () => {
  const build = readFileSync(join(root, "build.mjs"), "utf8");
  const icons = new Set(widgets.flatMap((w) => (w.actions ?? []).map((a) => a.icon)).filter((icon) => icon.startsWith("assets/")));
  for (const icon of icons) assert.ok(build.includes(`"${icon}"`), `${icon} is not in build.mjs`);
});

test("every widget whose module offers exports has the permission the host needs to show them", async () => {
  for (const [id, module] of Object.entries(WIDGETS)) {
    const widget = widgets.find((w) => w.id === id);
    const exposed = module.initialize({ model: { get: () => undefined, on() {}, off() {} } });
    assert.equal(typeof exposed?.exportOptions === "function", widget.permissions.includes("core:export:provide"), `${id}: exports and core:export:provide go together`);
  }
});
