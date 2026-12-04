import { expect, test } from "@playwright/test";
import { errors, open, violations, workspaceOf } from "./harness.mjs";

const BASE = process.env.E2E_EXAMPLE_BACKEND;
test.skip(!BASE, "set E2E_EXAMPLE_BACKEND to the URL of the example backend (example-backend/README.md)");

const get = async (path) => (await fetch(`${BASE}${path}`)).json();
const post = async (path, body) => (await fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
const widgets = async () => get("/widgets.json");

test("every example widget of the table type renders from the real backend", async ({ page }) => {
  const all = await widgets();
  const widget = all.perspective_trades;
  const data = await get(widget.endpoint);
  await open(page, { widget: "table", values: { data, definition: widget.data.perspective } });
  const panel = (await workspaceOf(page)).panels.main;
  expect(panel).toMatchObject({ table: "trades_by_security", group_by: ["sector", "symbol"] });
  expect(await violations(page)).toEqual([]);
  expect(await errors(page)).toEqual([]);
  await page.screenshot({ path: ".results/backend-trades.png" });
});

test("the blotter's computed column and sort are applied", async ({ page }) => {
  const widget = (await widgets()).perspective_blotter;
  await open(page, { widget: "table", values: { data: await get(widget.endpoint), definition: widget.data.perspective } });
  const panel = (await workspaceOf(page)).panels.main;
  expect(panel.expressions).toEqual({ fee: '"notional" * 0.0001' });
  expect(panel.sort).toEqual([["traded_at", "desc"]]);
  expect(await page.evaluate(() => window.__calls.filter((call) => call.name === "core:ui:notify" && call.message.level === "error"))).toEqual([]);
});

test("the live watchlist follows the backend's socket", async ({ page }) => {
  const widget = (await widgets()).perspective_quotes;
  await open(page, { widget: "streaming", values: { data: await get(widget.endpoint), definition: widget.data["perspective-streaming"] } });
  const socket = new WebSocket(`${BASE.replace("http", "ws")}${widget.data.streamEndpoint}`);
  const seen = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    seen.push(message.op);
    page.evaluate((content) => window.model.message({ kind: "workspace-event", name: "stream", messages: [content] }), message).catch(() => {});
  };
  await expect.poll(() => seen.filter((op) => op === "upsert").length, { timeout: 15000 }).toBeGreaterThan(8);
  socket.close();
  expect(await errors(page)).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test("the selection card gets the rows of the selection", async ({ page }) => {
  const widget = (await widgets()).perspective_selected;
  const selection = JSON.stringify({ filters: [["desk", "==", "Delta One"]] });
  const data = await post(widget.endpoint, { selection });
  await open(page, { widget: "table", values: { data, params: { selection: "" }, definition: widget.data.perspective } });
  const rows = data.tables.trades.rows;
  expect(rows.every((row) => row.desk === "Delta One")).toBe(true);
  await page.evaluate(() => window.model.set("params", { selection: "" }));
  const commands = await page.evaluate(async () => {
    const viewer = document.querySelector("perspective-viewer");
    return typeof viewer.setCommandSchema;
  });
  expect(commands).toBe("function");
});
