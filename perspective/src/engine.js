import perspective from "@perspective-dev/client";
import perspectiveViewer from "@perspective-dev/viewer";
import "@perspective-dev/viewer-datagrid";
import "@perspective-dev/viewer-charts";
import "@perspective-dev/viewer-summary";
import { routeChartsWorker } from "./charts-worker.js";

export const ASSETS = {
  server: "assets/perspective-server.wasm",
  viewer: "assets/perspective-viewer.wasm",
  migrate: "assets/perspective-migrate.wasm",
  worker: "assets/perspective-server.worker.js",
  chartsWorker: "assets/perspective-charts.worker.js",
  chartsClient: "assets/perspective-charts.client.js",
};

export function bytesOf(view) {
  if (view instanceof Uint8Array) return view;
  if (ArrayBuffer.isView(view)) return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  return new Uint8Array(view);
}

export function startWorker(source) {
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  return worker;
}

let booting;

export function boot(invoke) {
  booting ??= (async () => {
    const read = async (path) => {
      const [, buffers] = await invoke("core:asset:read", { path }, { timeout: 120_000 });
      return bytesOf(buffers[0]);
    };
    const [server, viewer, migrate, worker, chartsWorker, chartsClient] = await Promise.all([
      read(ASSETS.server),
      read(ASSETS.viewer),
      read(ASSETS.migrate),
      read(ASSETS.worker),
      read(ASSETS.chartsWorker),
      read(ASSETS.chartsClient),
    ]);
    await perspectiveViewer.init({ server, viewer, migrate });
    const sourceUrl = (bytes) => URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));
    globalThis.Worker = routeChartsWorker({ Worker: globalThis.Worker, workerUrl: sourceUrl(chartsWorker), clientUrl: sourceUrl(chartsClient) });
    return { workerSource: new TextDecoder().decode(worker) };
  })().catch((error) => {
    booting = undefined;
    throw error;
  });
  return booting;
}

export async function openClient(invoke) {
  const { workerSource } = await boot(invoke);
  return perspective.worker(Promise.resolve(startWorker(workerSource)));
}

export async function openRemoteClient(invoke, transport) {
  await boot(invoke);
  return perspective.make_client(transport.send);
}

export const validate = (kind, config, options) => perspective.validate(kind, config, options);
export const migrate = (kind, config) => perspective.migrate(kind, config);
