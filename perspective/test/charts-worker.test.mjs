import assert from "node:assert/strict";
import test from "node:test";
import { CHARTS_WORKER_NAME, routeChartsWorker } from "../src/charts-worker.js";

class FakeWorker {
  static made = [];
  posted = [];
  constructor(url, options) {
    FakeWorker.made.push({ url, options });
  }
  postMessage(data, transfer) {
    this.posted.push({ data, transfer });
  }
}

const routed = () => routeChartsWorker({ Worker: FakeWorker, workerUrl: "blob:null/charts", clientUrl: "blob:null/client" });

test("the chart renderer starts as a classic worker from the plugin's own source, the rest are left alone", () => {
  FakeWorker.made.length = 0;
  const Routed = routed();
  new Routed("blob:null/theirs", { type: "module", name: CHARTS_WORKER_NAME });
  new Routed("blob:null/engine");
  new Routed("blob:null/other", { name: "other" });
  assert.deepEqual(FakeWorker.made, [
    { url: "blob:null/charts", options: { name: CHARTS_WORKER_NAME } },
    { url: "blob:null/engine", options: undefined },
    { url: "blob:null/other", options: { name: "other" } },
  ]);
});

test("the renderer's init message names the plugin's own client module, other messages pass unchanged", () => {
  const Routed = routed();
  const worker = new Routed("blob:null/theirs", { type: "module", name: CHARTS_WORKER_NAME });
  const canvas = {};
  worker.postMessage({ sessionId: 1, msg: { kind: "init", clientWorkerURL: "blob:null/entry", glCanvas: canvas } }, [canvas]);
  worker.postMessage({ sessionId: 1, msg: { kind: "redraw" } });
  assert.deepEqual(worker.posted, [
    { data: { sessionId: 1, msg: { kind: "init", clientWorkerURL: "blob:null/client", glCanvas: canvas } }, transfer: [canvas] },
    { data: { sessionId: 1, msg: { kind: "redraw" } }, transfer: undefined },
  ]);
  const other = new Routed("blob:null/engine");
  other.postMessage({ sessionId: 1, msg: { kind: "init", clientWorkerURL: "blob:null/entry" } });
  assert.equal(other.posted[0].data.msg.clientWorkerURL, "blob:null/entry");
});
