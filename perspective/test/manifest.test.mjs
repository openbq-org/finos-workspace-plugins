import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { composeManifest } from "../schema/compose.mjs";
import { ACTIONS } from "../src/actions.js";
import { VIEW_KEYS } from "../src/view.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = composeManifest();
const widgets = Object.fromEntries(manifest.contributes.widgets.map((widget) => [widget.id, widget]));
const skill = readFileSync(join(root, "src/skills/perspective.md"), "utf8");
const entry = readFileSync(join(root, "src/entry.js"), "utf8");

test("the four widgets handle four types", () => {
  assert.deepEqual(Object.keys(widgets), ["table", "streaming", "virtual", "websocket"]);
  assert.deepEqual(Object.values(widgets).map((widget) => widget.handles[0].type), ["perspective", "perspective-streaming", "perspective-virtual", "perspective-websocket"]);
  for (const id of Object.keys(widgets)) assert.match(entry, new RegExp(`\\b${id}\\b`));
});

test("every widget asks only for what the host pairs with its buttons and menu", () => {
  for (const widget of Object.values(widgets)) {
    const navbar = widget.actions.some((action) => action.placement === "navbar");
    const menu = widget.actions.some((action) => action.placement === "menu");
    assert.equal(widget.permissions.includes("core:ui:button"), navbar, widget.id);
    assert.equal(widget.permissions.includes("core:ui:menu"), menu, widget.id);
    assert.equal(new Set(widget.permissions).size, widget.permissions.length);
    if (widget.permissions.includes("core:dashboard:add-widget")) assert.ok(widget.actions.some((action) => !action.toggles));
  }
  assert.ok(widgets.streaming.permissions.includes("core:data:stream"));
  assert.ok(widgets.virtual.permissions.includes("core:backend:call"));
  assert.ok(widgets.virtual.permissions.includes("core:data:read") && widgets.virtual.model.traits.data.bind === "data", "the virtual widget reads its rows when the card is switched to them");
  assert.ok(!widgets.virtual.permissions.includes("core:data:query"));
  assert.ok(!widgets.table.permissions.includes("core:data:stream"));
  assert.ok(!widgets.virtual.permissions.includes("core:dashboard:add-widget"));
  assert.ok(widgets.websocket.permissions.includes("core:data:read"));
  for (const name of ["core:backend:call", "core:data:stream", "core:data:query", "core:dashboard:add-widget"]) assert.ok(!widgets.websocket.permissions.includes(name), name);
  assert.ok(Object.values(widgets.websocket.model.traits).some((trait) => trait.bind === "data"));
});

test("an artifact needs data, and only the table widget has one", () => {
  assert.ok(widgets.table.artifact);
  assert.ok(widgets.table.permissions.includes("core:data:read"));
  assert.ok(!widgets.streaming.artifact && !widgets.virtual.artifact && !widgets.websocket.artifact);
  assert.ok(Object.values(widgets.table.model.traits).some((trait) => trait.bind === "data"));
});

test("every action the manifest declares has a handler", () => {
  const known = new Set(Object.values(ACTIONS));
  for (const widget of Object.values(widgets)) for (const action of widget.actions) assert.ok(known.has(action.id), `${widget.id}: ${action.id}`);
});

test("the definitions share one description of the view", () => {
  const shared = VIEW_KEYS.filter((key) => key !== "plugin_config" && key !== "columns_config" && key !== "theme");
  const base = widgets.table.handles[0].definition.properties;
  for (const key of shared) assert.ok(key in base, key);
  for (const id of ["streaming", "virtual", "websocket"]) {
    const properties = widgets[id].handles[0].definition.properties;
    for (const key of shared) assert.deepEqual(properties[key], base[key], `${id}.${key}`);
  }
  assert.deepEqual(widgets.streaming.handles[0].definition, widgets.table.handles[0].definition);
});

test("the plugin names in the definition are the ones the skill teaches", () => {
  for (const name of widgets.table.handles[0].definition.properties.plugin.enum) assert.ok(skill.includes(`\`${name}\``), name);
});

test("the view setting fits the card's limit and every text fits its bound", () => {
  for (const widget of Object.values(widgets)) {
    assert.ok(widget.settings.schema.properties.view.maxLength <= 24000);
    assert.ok(widget.name.length <= 80);
    assert.ok(widget.description.length <= 300);
    assert.ok(widget.handles[0].response.description.length <= 300);
    assert.ok(widget.actions.length <= 12);
  }
  assert.ok(manifest.description.length <= 300);
  assert.ok(manifest.contributes.skills[0].description.length <= 300);
  assert.ok(Buffer.byteLength(skill) <= 32 * 1024);
});

test("the policy asks only for what the engine and the maps need", () => {
  assert.deepEqual(manifest.csp["script-src"], ["'wasm-unsafe-eval'"]);
  assert.deepEqual(manifest.csp["connect-src"], ["blob:"]);
  assert.deepEqual(manifest.csp["img-src"], ["https://tile.openstreetmap.org", "https://tiles.versatiles.org"]);
  for (const directive of Object.keys(manifest.csp)) assert.ok(manifest.cspNotes[directive], directive);
});

test("the server side is one backend with two routes, two data sources and no secrets or proxies", () => {
  assert.equal(manifest.secrets, undefined);
  assert.equal(manifest.identity, "pseudonymous");
  assert.equal(manifest.server.proxies, undefined);
  assert.equal(manifest.server.network, undefined);
  assert.equal(manifest.server.backend.protocol, 1);
  assert.deepEqual(manifest.dataSources.map((source) => source.id), ["duckdb", "clickhouse"]);
  for (const source of manifest.dataSources) assert.ok(source.purpose.length <= 300, source.id);
  const routes = Object.fromEntries(manifest.server.backend.routes.map((route) => [route.id, route]));
  assert.deepEqual(Object.keys(routes), ["request", "close"]);
  for (const route of Object.values(routes)) {
    assert.equal(route.secrets, undefined);
    assert.deepEqual(route.args.engine, { type: "enum", values: ["duckdb", "clickhouse"], required: true });
    assert.deepEqual(route.args.session, { type: "string", maxLength: 64, required: true });
    assert.ok(route.response.maxBytes <= 5 * 1024 * 1024 && route.response.timeoutMs <= 30000, route.id);
  }
  assert.deepEqual(routes.request.args.messages, { type: "string", maxLength: 32768, required: true });
  assert.deepEqual(routes.request.args.features, { type: "string", maxLength: 4096 });
  assert.deepEqual(routes.request.args.page_size, { type: "number", minimum: 10, maximum: 2000 });
  assert.equal(routes.close.args.features, undefined);
  assert.equal(routes.close.args.messages, undefined);
  const widgetsWithRoutes = Object.values(widgets).filter((widget) => widget.server);
  assert.deepEqual(widgetsWithRoutes.map((widget) => widget.id), ["virtual"]);
  assert.equal(widgets.websocket.server, undefined);
  assert.equal(widgets.websocket.handles[0].definition.required, undefined);
  assert.equal(widgets.websocket.handles[0].definition.properties.engine, undefined);
  assert.equal(widgets.websocket.handles[0].definition.$defs.type_engine, undefined);
  assert.deepEqual(widgets.virtual.server.routes, ["request", "close"]);
  for (const widget of Object.values(widgets)) assert.equal(widget.permissions.includes("core:backend:call"), Boolean(widget.server), widget.id);
  const definition = widgets.virtual.handles[0].definition;
  assert.deepEqual(definition.required, ["engine", "table"]);
  assert.deepEqual(definition.$defs.type_engine.enum, ["duckdb", "clickhouse"]);
  const features = definition.$defs.type_features.properties;
  assert.deepEqual(Object.keys(features).sort(), ["aggregates", "expand_collapse", "expressions", "filter_ops", "group_by", "group_rollup_mode", "on_update", "sort", "split_by", "split_rollup_mode", "update", "view_derivations", "window_aggregates"]);
  assert.equal(definition.$defs.type_features.additionalProperties, false);
  assert.deepEqual(definition.$defs.type_pageSize, { type: "integer", minimum: 10, maximum: 2000, description: definition.$defs.type_pageSize.description });
});

test("no schema that the plugin publishes has a null type", () => {
  const nulls = [];
  const walk = (node, where) => {
    if (Array.isArray(node)) return node.forEach((item, i) => walk(item, `${where}/${i}`));
    if (!node || typeof node !== "object") return;
    const type = node.type;
    if (type === "null" || (Array.isArray(type) && type.includes("null"))) nulls.push(where);
    for (const [key, value] of Object.entries(node)) walk(value, `${where}/${key}`);
  };
  walk(manifest, "");
  assert.deepEqual(nulls, []);
});
