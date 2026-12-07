import { composeManifest } from "../schema/compose.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ENGINES, REFUSALS, refuse } from "../src/backend-routes.js";

test("the engines are the data sources and the enum of the manifest", () => {
  const manifest = composeManifest();
  assert.deepEqual(ENGINES, manifest.dataSources.map((source) => source.id));
  assert.deepEqual(ENGINES, manifest.contributes.widgets.find((widget) => widget.id === "virtual").handles[0].definition.$defs.type_engine.enum);
});

test("a refused call says what to do, and any other error is left as it was", () => {
  for (const name of Object.keys(REFUSALS)) {
    const error = Object.assign(new Error("raw"), { name });
    assert.equal(refuse(error).message, REFUSALS[name]);
  }
  const other = new Error("something else");
  assert.equal(refuse(other), other);
  assert.equal(refuse(undefined), undefined);
});
