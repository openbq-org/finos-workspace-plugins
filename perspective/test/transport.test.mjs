import assert from "node:assert/strict";
import test from "node:test";
import { createPacer } from "../src/pace.js";
import { MAX_ARGUMENT_CHARACTERS, createTransport, fromBase64, newSessionId, toBase64 } from "../src/transport.js";

const instant = () => createPacer({ burst: 1000, sleep: async () => {} });

test("bytes survive base64 in both directions, large ones included", () => {
  for (const size of [0, 1, 2, 3, 100, 70_000]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 7) % 256);
    assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  }
});

test("a session id is 32 hex characters, a new one each time, as the backend's route accepts", () => {
  const ids = new Set(Array.from({ length: 50 }, newSessionId));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^[0-9a-f]{32}$/);
});

function build(invoke, pacer = instant()) {
  const handled = [];
  const client = { handle_response: async (bytes) => handled.push(bytes) };
  const transport = createTransport({ invoke, engine: "duckdb", session: "session-1234", pacer, timeout: 5000, refuse: (error) => new Error(`refused: ${error.message}`) });
  transport.bind(client);
  return { transport, handled };
}

const answer = (...texts) => [{ messages: texts.map((bytes) => toBase64(Uint8Array.from(bytes))) }, []];

test("a request goes to the request route with the engine, the session and a list of messages, and every answer reaches the client in order", async () => {
  const calls = [];
  const { transport, handled } = build(async (name, message, options) => {
    calls.push({ name, message, options });
    return answer([1, 2], [3]);
  });
  await transport.send(Uint8Array.of(9, 8, 7));
  assert.deepEqual(calls, [
    { name: "core:backend:call", message: { route: "request", args: { engine: "duckdb", session: "session-1234", messages: JSON.stringify([toBase64(Uint8Array.of(9, 8, 7))]) } }, options: { timeout: 5000 } },
  ]);
  assert.deepEqual(handled, [Uint8Array.of(1, 2), Uint8Array.of(3)]);
});

test("messages that wait for their turn go in one call, in order, and calls are made one at a time", async () => {
  let running = 0;
  let most = 0;
  const calls = [];
  const { transport } = build(async (_name, message) => {
    running += 1;
    most = Math.max(most, running);
    calls.push(JSON.parse(message.args.messages).map((text) => fromBase64(text)[0]));
    await new Promise((resolve) => setTimeout(resolve, 5));
    running -= 1;
    return answer();
  });
  await Promise.all([1, 2, 3, 4, 5].map((n) => transport.send(Uint8Array.of(n))));
  assert.equal(most, 1);
  assert.deepEqual(calls.flat(), [1, 2, 3, 4, 5]);
  assert.ok(calls.length < 5);
});

test("a batch stops at the argument limit, and the rest follow in the next call", async () => {
  const calls = [];
  const { transport } = build(async (_name, message) => {
    calls.push(JSON.parse(message.args.messages).length);
    return answer();
  });
  const big = new Uint8Array(12_000);
  await Promise.all([1, 2, 3, 4, 5].map(() => transport.send(big)));
  assert.equal(calls.reduce((a, b) => a + b, 0), 5);
  assert.ok(calls.length >= 2 && Math.max(...calls) <= Math.floor(MAX_ARGUMENT_CHARACTERS / 16_000) + 1);
  for (const count of calls) assert.ok(count >= 1);
});

test("a rate limit is retried with the same messages, and any other refusal rejects every message of the batch with the readable reason", async () => {
  const seen = [];
  let tries = 0;
  const { transport } = build(async (_name, message) => {
    tries += 1;
    seen.push(message.args.messages);
    if (tries < 3) throw Object.assign(new Error("rate_limited: too many server calls"), { name: "rate_limited" });
    return answer();
  });
  await Promise.all([transport.send(Uint8Array.of(1)), transport.send(Uint8Array.of(2))]);
  assert.equal(tries, 3);
  assert.equal(new Set(seen).size, 1);
  const failing = build(async () => {
    throw new Error("the endpoint did not answer");
  });
  const results = await Promise.allSettled([failing.transport.send(Uint8Array.of(1)), failing.transport.send(Uint8Array.of(2))]);
  assert.deepEqual(results.map((result) => result.status), ["rejected", "rejected"]);
  assert.match(results[0].reason.message, /refused: the endpoint did not answer/);
});

test("closing sends the close route and never throws", async () => {
  const calls = [];
  const { transport } = build(async (_name, message) => {
    calls.push(message);
    throw new Error("gone");
  });
  await transport.close();
  assert.deepEqual(calls, [{ route: "close", args: { engine: "duckdb", session: "session-1234" } }]);
});

test("the arguments that the card adds travel with every request, after the engine and the session", async () => {
  const calls = [];
  const transport = createTransport({
    invoke: async (name, message) => {
      calls.push(message);
      return answer([1]);
    },
    engine: "duckdb",
    session: "session-1234",
    pacer: instant(),
    timeout: 5000,
    refuse: (error) => error,
    extra: { features: '{"expressions":false}', page_size: 500 },
  });
  transport.bind({ handle_response: async () => {} });
  await transport.send(Uint8Array.of(1));
  await transport.send(Uint8Array.of(2));
  assert.equal(calls.length, 2);
  for (const call of calls) assert.deepEqual(Object.keys(call.args), ["engine", "session", "features", "page_size", "messages"]);
  assert.equal(calls[0].args.page_size, 500);
});
