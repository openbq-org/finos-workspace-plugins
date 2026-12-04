import assert from "node:assert/strict";
import test from "node:test";
import { createPacer } from "../src/pace.js";

function clock() {
  let at = 0;
  return { now: () => at, sleep: async (ms) => { at += ms; }, elapsed: () => at };
}

test("the first calls of a burst go at once and later ones follow the rate", async () => {
  const time = clock();
  const pacer = createPacer({ perSecond: 2, burst: 3, now: time.now, sleep: time.sleep });
  const starts = [];
  await Promise.all(Array.from({ length: 6 }, () => pacer.run(async () => starts.push(time.elapsed()))));
  assert.deepEqual(starts.slice(0, 3), [0, 0, 0]);
  assert.deepEqual(starts.slice(3), [500, 1000, 1500]);
});

test("calls run one at a time, in the order they were made", async () => {
  const time = clock();
  const pacer = createPacer({ now: time.now, sleep: time.sleep });
  const order = [];
  let running = 0;
  await Promise.all(
    [1, 2, 3].map((id) =>
      pacer.run(async () => {
        running += 1;
        assert.equal(running, 1);
        await Promise.resolve();
        order.push(id);
        running -= 1;
      }),
    ),
  );
  assert.deepEqual(order, [1, 2, 3]);
});

test("a rate_limited answer is retried after a pause and then succeeds", async () => {
  const time = clock();
  const pacer = createPacer({ perSecond: 2, burst: 4, now: time.now, sleep: time.sleep });
  let tries = 0;
  const value = await pacer.run(async () => {
    tries += 1;
    if (tries < 3) throw new Error("rate_limited: too many server calls");
    return "ok";
  });
  assert.equal(value, "ok");
  assert.equal(tries, 3);
  assert.ok(time.elapsed() >= 1000);
});

test("the host's refusal, which names rate_limited only in its name, is retried", async () => {
  const time = clock();
  const pacer = createPacer({ perSecond: 2, burst: 4, now: time.now, sleep: time.sleep });
  let tries = 0;
  const value = await pacer.run(async () => {
    tries += 1;
    if (tries < 2) throw Object.assign(new Error("Too many calls to the server"), { name: "rate_limited" });
    return "ok";
  });
  assert.equal(value, "ok");
  assert.equal(tries, 2);
});

test("other errors are not retried, and one failure does not stop the next call", async () => {
  const time = clock();
  const pacer = createPacer({ now: time.now, sleep: time.sleep });
  let tries = 0;
  await assert.rejects(
    pacer.run(async () => {
      tries += 1;
      throw new Error("unavailable: the endpoint did not answer");
    }),
    /unavailable/,
  );
  assert.equal(tries, 1);
  assert.equal(await pacer.run(async () => "next"), "next");
});

test("a call that stays rate limited gives up after the retries", async () => {
  const time = clock();
  const pacer = createPacer({ retries: 2, now: time.now, sleep: time.sleep });
  let tries = 0;
  await assert.rejects(
    pacer.run(async () => {
      tries += 1;
      throw new Error("rate_limited: too many server calls");
    }),
    /rate_limited/,
  );
  assert.equal(tries, 3);
});

test("the default pace is the frame's own limit of two calls a second with a burst of ten, and a refusal is retried for a while", async () => {
  const { HOST_CALLS_PER_SECOND, PACED_BURST, RATE_LIMIT_RETRIES } = await import("../src/pace.js");
  assert.equal(HOST_CALLS_PER_SECOND, 2);
  assert.equal(PACED_BURST, 10);
  assert.ok(RATE_LIMIT_RETRIES >= 40);
});
