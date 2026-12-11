import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { DIAGRAM_OPTIONS, MAX_DIAGRAM_SETTING, MAX_SOURCE, SECURE_KEYS, SETTINGS } from "../src/diagram.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "src/plugin.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const [widget] = manifest.contributes.widgets;

test("one widget handles the mermaid type, and the plugin is a package of its own", () => {
  assert.equal(manifest.id, "mermaid");
  assert.equal(manifest.contributes.widgets.length, 1);
  assert.deepEqual(widget.handles.map((h) => h.type), ["mermaid"]);
  assert.equal(widget.handles[0].response.accepts, "json");
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
});

test("the widget asks for what its module uses, and nothing else", () => {
  assert.deepEqual(widget.permissions, ["core:data:read", "core:export:provide", "core:copilot:context", "core:ui:open-link"]);
  assert.equal(manifest.csp, undefined);
});

test("the artifact takes the diagram text in a closed, bounded schema", () => {
  const { data, description } = widget.artifact;
  assert.ok(description.length > 0 && description.length <= 300);
  assert.equal(data.additionalProperties, false);
  assert.deepEqual(data.required, ["diagram"]);
  assert.equal(data.properties.diagram.type, "string");
  assert.ok(data.properties.diagram.maxLength <= 50_000);
});

test("the definition, the artifact's options and the settings are the ones the module reads", () => {
  const [handle] = widget.handles;
  assert.deepEqual(handle.definition, { type: "object", additionalProperties: false, properties: DIAGRAM_OPTIONS });
  const { diagram, ...options } = widget.artifact.data.properties;
  assert.deepEqual(options, DIAGRAM_OPTIONS);
  assert.deepEqual(diagram, { type: "string", maxLength: MAX_DIAGRAM_SETTING });
  assert.deepEqual(widget.settings, { schema: { type: "object", properties: SETTINGS }, defaults: {} });
  assert.equal(widget.model, undefined);
});

const FRAGMENT_KEYWORDS = new Set([
  "title", "description", "default", "examples", "type", "properties", "required", "additionalProperties", "items", "enum",
  "const", "minimum", "maximum", "minLength", "maxLength", "pattern", "minItems", "maxItems",
]);

function closedAndBounded(node, where = "") {
  const problems = Object.keys(node).filter((key) => !FRAGMENT_KEYWORDS.has(key)).map((key) => `${where}: ${key} is not allowed`);
  if (node.enum) return node.enum.length ? problems : [...problems, `${where}: empty enum`];
  if (node.type === "object") {
    if (node.additionalProperties !== false) problems.push(`${where}: open object`);
    for (const [key, child] of Object.entries(node.properties ?? {})) problems.push(...closedAndBounded(child, `${where}/${key}`));
  } else if (node.type === "string") {
    if (!Number.isInteger(node.maxLength) && node.pattern === undefined) problems.push(`${where}: unbounded string`);
  } else if (!["boolean", "number", "integer"].includes(node.type)) problems.push(`${where}: no type`);
  return problems;
}

test("the definition and the artifact data are closed and bounded, as the host requires", () => {
  assert.deepEqual(closedAndBounded(widget.handles[0].definition), []);
  assert.deepEqual(closedAndBounded(widget.artifact.data), []);
  assert.ok(JSON.stringify(widget.handles[0].definition).length < 64 * 1024);
});

test("the settings are a flat form of simple, bounded properties", () => {
  const allowed = new Set(["title", "description", "default", "examples", "type", "enum", "minimum", "maximum", "maxLength"]);
  for (const [name, prop] of Object.entries(widget.settings.schema.properties)) {
    assert.match(name, /^[A-Za-z][A-Za-z0-9_]{0,63}$/);
    assert.deepEqual(Object.keys(prop).filter((key) => !allowed.has(key)), [], name);
    if (prop.enum) assert.ok(prop.enum.length > 0 && prop.enum.length <= 100, name);
    else assert.ok(["string", "number", "integer", "boolean"].includes(prop.type), name);
    if (prop.type === "string" && !prop.enum) assert.ok(Number.isInteger(prop.maxLength), name);
  }
  assert.ok(widget.settings.schema.properties.diagram.maxLength <= MAX_SOURCE);
});

test("no option or setting is one of the keys that decide what a diagram may do", () => {
  const names = [...Object.keys(widget.settings.schema.properties), ...Object.keys(DIAGRAM_OPTIONS)];
  const locked = SECURE_KEYS.filter((key) => key !== "fontSize");
  for (const key of [...locked, "theme", "dompurifyConfig", "elk"]) assert.ok(!names.includes(key), key);
});

test("every skill the manifest lists is a markdown file under src/skills, with a slug and a description", () => {
  assert.ok(manifest.contributes.skills.length > 0);
  for (const skill of manifest.contributes.skills) {
    assert.match(skill.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(skill.description.length > 0 && skill.description.length <= 300);
    assert.match(skill.file, /^skills\/[A-Za-z0-9._-]+\.md$/);
    const path = join(root, "src", skill.file);
    assert.ok(existsSync(path), `${skill.file} is missing`);
    const text = readFileSync(path, "utf8");
    assert.ok(text.trim().length > 0 && Buffer.byteLength(text) <= 32 * 1024);
  }
});

test("the icon and the stylesheet the manifest names are in the source", () => {
  assert.ok(existsSync(join(root, "src", manifest.icon)));
  for (const style of manifest.entry.styles) assert.ok(existsSync(join(root, "src", style)));
});
