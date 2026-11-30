import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import plugin, { text } from "../src/entry.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "src/plugin.json"), "utf8"));

test("the plugin id is the folder's name", () => {
  assert.equal(manifest.id, basename(root));
});

test("every file the manifest names is in src/", () => {
  for (const path of [manifest.icon, ...manifest.entry.styles]) assert.ok(existsSync(join(root, "src", path)), path);
  assert.ok(existsSync(join(root, "src/entry.js")));
});

test("each widget handles a type of its own", () => {
  const types = manifest.contributes.widgets.flatMap((widget) => widget.handles.map((handle) => handle.type));
  assert.ok(types.length > 0);
  assert.equal(new Set(types).size, types.length);
});

test("the module renders, and the data reads as text", () => {
  assert.equal(typeof plugin.render, "function");
  assert.equal(text(null), "No data");
  assert.equal(text("hello"), "hello");
  assert.equal(text({ a: 1 }), '{\n  "a": 1\n}');
});
