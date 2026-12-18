import assert from "node:assert/strict";
import { test } from "node:test";

const { default: widget } = await import("../src/entry.js");

function start(data, config, definition) {
  const traits = { data, config, definition, theme: { mode: "dark", tokens: {} } };
  const model = { get: (name) => structuredClone(traits[name]), on() {}, off() {} };
  return widget.initialize({ model });
}

const SOURCE = "flowchart LR\n  A[Request] --> B[Reply]";

test("before anything is drawn the only export is the source", async () => {
  const exports = start({ diagram: SOURCE });
  assert.deepEqual(await exports.exportOptions(), [{ id: "source", label: "Source (Mermaid)", extension: "mmd", mime: "text/plain" }]);
  assert.equal(await exports.exportData("source"), SOURCE);
  assert.equal(await exports.exportData("svg"), null);
  assert.equal(await exports.exportData("png"), null);
});

test("a fenced diagram is exported without its fence", async () => {
  assert.equal(await start("```mermaid\n" + SOURCE + "\n```").exportData("source"), SOURCE);
});

test("with no diagram there is nothing to export and nothing for the agent", async () => {
  const exports = start({ rows: [] });
  assert.deepEqual(await exports.exportOptions(), []);
  assert.equal(await exports.copilotContext(), null);
});

test("the agent gets the diagram text", async () => {
  assert.deepEqual(await start({ diagram: SOURCE }).copilotContext(), { type: null, source: SOURCE });
});

test("the diagram setting is the source the card exports and the agent reads", async () => {
  const exports = start({ diagram: SOURCE }, { diagram: "sequenceDiagram\n  A->>B: hi" });
  assert.equal(await exports.exportData("source"), "sequenceDiagram\n  A->>B: hi");
  assert.deepEqual(await exports.copilotContext(), { type: null, source: "sequenceDiagram\n  A->>B: hi", sourceFrom: "setting" });
});

test("the agent reads the settings and the options in force, without the ones the schema refuses", async () => {
  const context = await start(
    { diagram: SOURCE, sequence: { mirrorActors: false } },
    { diagram: "  ", look: "neo", fontSize: 100 },
    { sequence: { showSequenceNumbers: true }, securityLevel: "loose" },
  ).copilotContext();
  assert.deepEqual(context, {
    type: null,
    source: SOURCE,
    settings: { look: "neo" },
    options: { sequence: { showSequenceNumbers: true, mirrorActors: false } },
  });
});
