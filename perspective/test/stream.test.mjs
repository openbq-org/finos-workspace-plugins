import assert from "node:assert/strict";
import { test } from "node:test";
import { coalesce, createBatcher, operationOf, statusText } from "../src/stream.js";

test("messages become operations on a table", () => {
  assert.deepEqual(operationOf({ op: "upsert", rows: [{ a: 1 }] }), { op: "upsert", table: "data", rows: [{ a: 1 }] });
  assert.deepEqual(operationOf({ op: "snapshot", table: "quotes", rows: [{ q: { a: 1 } }] }), { op: "snapshot", table: "quotes", rows: [{ "q.a": 1 }] });
  assert.deepEqual(operationOf({ op: "remove", ids: ["x"] }), { op: "remove", table: "data", ids: ["x"] });
  assert.equal(operationOf({ op: "upsert" }), null);
  assert.equal(operationOf({ op: "explode", rows: [] }), null);
  assert.equal(operationOf("text"), null);
});

test("a snapshot replaces what came before it for that table only", () => {
  const out = coalesce([
    { op: "upsert", table: "a", rows: [{ id: 1 }] },
    { op: "upsert", table: "b", rows: [{ id: 2 }] },
    { op: "snapshot", table: "a", rows: [{ id: 9 }] },
    { op: "upsert", table: "a", rows: [{ id: 10 }] },
    { op: "upsert", table: "a", rows: [{ id: 11 }] },
    { op: "remove", table: "a", ids: [9] },
    { op: "remove", table: "a", ids: [10] },
  ]);
  assert.deepEqual(out, [
    { op: "upsert", table: "b", rows: [{ id: 2 }] },
    { op: "snapshot", table: "a", rows: [{ id: 9 }] },
    { op: "upsert", table: "a", rows: [{ id: 10 }, { id: 11 }] },
    { op: "remove", table: "a", ids: [9, 10] },
  ]);
});

test("the batcher applies each batch once, in order, after the delay", async () => {
  const applied = [];
  let timer = null;
  const batcher = createBatcher({
    apply: async (batch) => applied.push(batch),
    schedule: (callback) => (timer = callback),
    cancel: () => (timer = null),
  });
  assert.equal(batcher.push({ op: "upsert", rows: [{ id: 1 }] }), true);
  assert.equal(batcher.push({ op: "upsert", rows: [{ id: 2 }] }), true);
  assert.equal(batcher.push({ nonsense: true }), false);
  assert.equal(batcher.pending(), 2);
  assert.equal(applied.length, 0);
  timer();
  await batcher.flush();
  assert.deepEqual(applied, [[{ op: "upsert", table: "data", rows: [{ id: 1 }, { id: 2 }] }]]);
  await batcher.flush();
  assert.equal(applied.length, 1);
});

test("a failing batch does not stop the next one, and stop drops the queue", async () => {
  let calls = 0;
  const batcher = createBatcher({
    apply: async () => {
      calls += 1;
      if (calls === 1) throw new Error("boom");
    },
    schedule: () => 1,
    cancel: () => {},
  });
  batcher.push({ op: "upsert", rows: [{ id: 1 }] });
  await batcher.flush();
  batcher.push({ op: "upsert", rows: [{ id: 2 }] });
  await batcher.flush();
  assert.equal(calls, 2);
  batcher.push({ op: "upsert", rows: [{ id: 3 }] });
  batcher.stop();
  assert.equal(batcher.pending(), 0);
});

test("the status line says what the connection is doing", () => {
  assert.equal(statusText({ state: "live" }), "Live");
  assert.equal(statusText({ state: "retrying", retryIn: 3 }), "Disconnected, retrying in 3 s");
  assert.equal(statusText({ state: "closed" }), "Closed");
  assert.equal(statusText({}), "Connecting…");
});
