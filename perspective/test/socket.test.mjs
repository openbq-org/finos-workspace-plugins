import assert from "node:assert/strict";
import { test } from "node:test";
import { addressOf, blockedMessage, createSocketTransport, describeAddress, retryDelay } from "../src/socket.js";

class FakeSocket {
  static all = [];
  constructor(url) {
    this.url = url;
    this.sent = [];
    FakeSocket.all.push(this);
  }
  send(bytes) {
    this.sent.push(bytes);
  }
  close() {
    this.closed = true;
  }
}

const setup = (options = {}) => {
  FakeSocket.all = [];
  const states = [];
  const timers = [];
  const responses = [];
  const errors = [];
  const transport = createSocketTransport({
    address: options.address ?? (() => "wss://perspective.test/ws?token=secret"),
    socket: (url) => new FakeSocket(url),
    onState: (state) => states.push(state),
    schedule: (callback, delay) => timers.push({ callback, delay }) && timers.length,
    cancel: () => {},
  });
  transport.bind({ handle_response: (data) => responses.push(data), handle_error: (reason, reconnect) => errors.push({ reason, reconnect }) });
  return { transport, states, timers, responses, errors, socket: () => FakeSocket.all.at(-1) };
};

test("the address is read for each connection, and the transport sends and receives binary frames", async () => {
  const { transport, socket, responses } = setup();
  const opening = transport.connect();
  assert.equal(socket().url, "wss://perspective.test/ws?token=secret");
  assert.equal(socket().binaryType, "arraybuffer");
  socket().onopen();
  await opening;
  await transport.send(new Uint8Array([1, 2, 3]));
  assert.deepEqual([...new Uint8Array(socket().sent[0])], [1, 2, 3]);
  socket().onmessage({ data: new Uint8Array([9]).buffer });
  assert.equal(responses.length, 1);
});

test("sending before the socket is open is refused", async () => {
  const { transport } = setup();
  await assert.rejects(transport.send(new Uint8Array([1])), /not open/);
});

test("a connection that never opens rejects without the token in the message", async () => {
  const { transport, socket } = setup();
  const opening = transport.connect();
  socket().onerror();
  await assert.rejects(opening, (error) => error.message.includes("perspective.test/ws") && !error.message.includes("secret"));
});

test("a lost connection tells the client, schedules a retry with backoff, and reconnects with the newest address", async () => {
  let address = "wss://perspective.test/ws?token=first";
  const { transport, socket, timers, errors, states } = setup({ address: () => address });
  const opening = transport.connect();
  socket().onopen();
  await opening;
  socket().onclose();
  assert.equal(errors.length, 1);
  assert.equal(transport.connected(), false);
  assert.equal(timers.at(-1).delay, 1000);
  assert.deepEqual(states.at(-1), { state: "retrying", retryIn: 1 });
  address = "wss://perspective.test/ws?token=second";
  const retrying = timers.at(-1).callback();
  assert.equal(socket().url, "wss://perspective.test/ws?token=second");
  socket().onopen();
  await retrying;
  assert.equal(transport.connected(), true);
  assert.deepEqual(states.at(-1), { state: "live" });
});

test("retries back off up to a limit and a refreshed address connects at once", async () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(retryDelay), [1000, 2000, 4000, 8000, 15000, 15000, 15000]);
  const { transport, socket, timers } = setup();
  const opening = transport.connect();
  socket().onopen();
  await opening;
  socket().onclose();
  const before = FakeSocket.all.length;
  transport.retryNow();
  assert.equal(FakeSocket.all.length, before + 1);
  assert.equal(timers.length, 1);
});

test("closing stops the retries and closes the socket", async () => {
  const { transport, socket, timers } = setup();
  const opening = transport.connect();
  socket().onopen();
  await opening;
  const open = socket();
  transport.close();
  assert.equal(open.closed, true);
  open.onclose?.();
  assert.equal(timers.length, 0);
  assert.equal(transport.connected(), false);
});

test("an address without a url is refused, and only the origin and path are ever shown", async () => {
  const { transport } = setup({ address: () => null });
  await assert.rejects(transport.connect(), /gave no address/);
  assert.equal(describeAddress("wss://perspective.test/ws?token=secret#x"), "wss://perspective.test/ws");
  assert.equal(describeAddress("nonsense"), "the server");
  assert.equal(addressOf({ url: "wss://x.test" }), "wss://x.test");
  assert.equal(addressOf({ url: 1 }), null);
  assert.equal(addressOf(null), null);
  assert.match(blockedMessage("wss://perspective.test/ws?token=secret"), /wss:\/\/perspective\.test/);
  assert.doesNotMatch(blockedMessage("wss://perspective.test/ws?token=secret"), /secret/);
});
