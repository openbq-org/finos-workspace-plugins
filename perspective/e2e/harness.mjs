import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const version = JSON.parse(readFileSync(join(here, "../package.json"), "utf8")).version;
export const dist = join(here, "../dist/perspective", version);

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const consoleLog = new WeakMap();
export const consoleErrors = (page) => consoleLog.get(page) ?? [];

export async function open(page, { widget, values, backend, connect, hidden = false }) {
  await page.exposeFunction("readAsset", (path) => readFileSync(join(dist, path)).toString("base64"));
  await page.exposeFunction("backend", async (body) => (backend ? backend(body) : {}));
  await page.route("http://host.test/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = path === "/" ? join(here, "frame.html") : path === "/host.js" ? join(here, "host.js") : join(dist, path.slice(1));
    const extension = file.slice(file.lastIndexOf("."));
    const content = readFileSync(file);
    route.fulfill({
      body: connect && path === "/" ? content.toString().replace("connect-src blob:", `connect-src blob: ${connect}`) : content,
      contentType: TYPES[extension] ?? "application/octet-stream",
      headers: { "access-control-allow-origin": "*", ...(path === "/" ? { "content-security-policy": "sandbox allow-scripts" } : {}) },
    });
  });
  consoleLog.set(page, []);
  page.on("console", (message) => {
    if (message.type() === "error") consoleLog.get(page).push(message.text());
  });
  page.on("pageerror", (error) => console.log("pageerror:", error.message));
  await page.goto("http://host.test/");
  if (hidden) await page.evaluate(() => Object.assign(document.getElementById("root").style, { width: "0px", height: "0px" }));
  await page.evaluate(({ widget, values }) => window.mount({ widget, values }), { widget, values });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  if (hidden) return;
  await waitFor(
    page,
    async () => {
      const viewer = document.querySelector("perspective-viewer");
      const workspace = viewer ? await viewer.saveWorkspace().catch(() => null) : null;
      return Boolean(workspace && Object.keys(workspace.panels).length);
    },
    null,
    60000,
  );
  await page.waitForTimeout(800);
}

export const workspaceOf = (page) =>
  page.evaluate(async () => {
    const viewer = document.querySelector("perspective-viewer");
    return viewer.saveWorkspace();
  });

const hosted = (page, name, read) =>
  page.evaluate(
    async ({ name, read }) => {
      const viewer = document.querySelector("perspective-viewer");
      const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
      const table = await client.open_table(name);
      return table[read]();
    },
    { name, read },
  );

export const schemaOf = (page, name) => hosted(page, name, "schema");
export const sizeOf = (page, name) => hosted(page, name, "size");

export const notices = (page) => page.evaluate(() => window.__calls.filter((call) => call.name === "core:ui:notify").map((call) => call.message));
export const violations = (page) => page.evaluate(() => window.__violations);
export const errors = (page) => page.evaluate(() => window.__errors);

export async function waitFor(page, check, argument, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await page.evaluate(check, argument).catch(() => false)) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`timed out after ${timeout} ms waiting for ${check}`);
}

export const settled = (page) =>
  waitFor(
    page,
    async () => {
      const viewer = document.querySelector("perspective-viewer");
      const read = async () => JSON.stringify(Object.keys((await viewer.saveWorkspace().catch(() => ({ panels: {} }))).panels));
      const first = await read();
      await new Promise((resolve) => setTimeout(resolve, 500));
      return first !== "[]" && first === (await read());
    },
    null,
    30000,
  );

export async function coloredPixels(page, buffer) {
  const scratch = await page.context().newPage();
  try {
    return await scratch.evaluate(async (base64) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      let colored = 0;
      for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 60) colored += 1;
      return colored;
    }, buffer.toString("base64"));
  } finally {
    await scratch.close();
  }
}
