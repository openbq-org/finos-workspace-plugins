import { expect, test } from "@playwright/test";
import { trades } from "./data.mjs";
import { createServerBackend } from "./server-backend.mjs";
import { errors, notices, open, settled, violations, waitFor, workspaceOf } from "./harness.mjs";

const TOKEN = "issued-for-the-user";

const rowsOf = (page, config) =>
  page.evaluate(async (next) => {
    const viewer = document.querySelector("perspective-viewer");
    if (next) await viewer.restore(next);
    await viewer.flush();
    const view = await viewer.getView({ mode: "clone" });
    try {
      return { rows: await view.to_json({ end_row: 12 }), size: await view.num_rows() };
    } finally {
      await view.delete();
    }
  }, config);

const newTrade = (id) => ({ ...trades[0], trade_id: id });
const urlOf = (server, token = TOKEN) => `ws://127.0.0.1:${server.port}/ws?token=${token}`;
const connect = (server) => `ws://127.0.0.1:${server.port}`;
const definition = { table: "trades", columns: ["symbol", "desk", "quantity", "notional"] };

test("an unchanged Perspective server's table is shown through Perspective's own client, grouped by the server and updated live", async ({ page }) => {
  const server = await createServerBackend();
  try {
    await open(page, { widget: "websocket", connect: connect(server), values: { data: { url: urlOf(server) }, definition } });
    await settled(page);
    expect((await workspaceOf(page)).panels.main.table).toBe("trades");
    const flat = await rowsOf(page);
    expect(flat.size).toBe(trades.length);
    const grouped = await rowsOf(page, { group_by: ["desk"], columns: ["quantity", "notional"] });
    expect(grouped.size).toBe(5);
    expect(grouped.rows[0].quantity).toBe(trades.reduce((total, row) => total + row.quantity, 0));
    await rowsOf(page, { group_by: [], columns: ["trade_id", "symbol"] });
    await server.table.update([newTrade(999001), newTrade(999002)]);
    await waitFor(page, async () => {
      const viewer = document.querySelector("perspective-viewer");
      const view = await viewer.getView({ mode: "clone" });
      try {
        return (await view.num_rows()) === 402;
      } finally {
        await view.delete();
      }
    });
    expect(server.attempts).toEqual([{ token: TOKEN, origin: "null" }]);
    expect(await page.evaluate(() => window.__calls.filter((call) => call.name.startsWith("core:backend") || call.name.startsWith("core:data")).length)).toBe(0);
    expect(await violations(page)).toEqual([]);
    expect(await errors(page)).toEqual([]);
    await expect(page.locator(".psp-status")).toHaveText("Live");
  } finally {
    await server.stop();
  }
});

test("a connection that drops comes back with the newest address and the viewer keeps updating", async ({ page }) => {
  const server = await createServerBackend();
  try {
    await open(page, { widget: "websocket", connect: connect(server), values: { data: { url: urlOf(server) }, definition } });
    await settled(page);
    server.drop();
    await expect(page.locator(".psp-status")).toContainText("Disconnected");
    await page.evaluate((url) => window.model.push("data", { url }), urlOf(server));
    await waitFor(page, () => document.querySelector(".psp-status")?.textContent === "Live", null, 30000);
    expect(server.attempts.length).toBe(2);
    await server.table.update([newTrade(999003)]);
    await waitFor(page, async () => {
      const viewer = document.querySelector("perspective-viewer");
      const view = await viewer.getView({ mode: "clone" });
      try {
        return (await view.num_rows()) === 401;
      } finally {
        await view.delete();
      }
    }, null, 30000);
    expect(await errors(page)).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("a server that refuses the token shows a message that never repeats the token", async ({ page }) => {
  const server = await createServerBackend();
  try {
    const failure = await open(page, { widget: "websocket", connect: connect(server), values: { data: { url: urlOf(server, "stolen-or-expired") }, definition } }).then(
      () => null,
      (error) => error.message,
    );
    expect(failure).toContain("did not accept the connection");
    expect(failure).not.toContain("stolen-or-expired");
    expect(server.attempts).toEqual([{ token: "stolen-or-expired", origin: "null" }]);
  } finally {
    await server.stop();
  }
});

test("a server the policy does not allow is named, and the superuser is told what to add", async ({ page }) => {
  const server = await createServerBackend();
  try {
    const failure = await open(page, { widget: "websocket", values: { data: { url: urlOf(server) }, definition } }).then(
      () => null,
      (error) => error.message,
    );
    expect(failure).toContain(`ws://127.0.0.1:${server.port}`);
    expect(failure).toContain("connect-src");
    expect(failure).not.toContain(TOKEN);
    expect(server.attempts).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("a table the server does not host is reported by name", async ({ page }) => {
  const server = await createServerBackend();
  try {
    const failure = await open(page, { widget: "websocket", connect: connect(server), values: { data: { url: urlOf(server) }, definition: { table: "orders" } } }).then(
      () => null,
      (error) => error.message,
    );
    expect(failure).toContain("The server hosts no table orders.");
    expect(await notices(page)).toEqual([]);
  } finally {
    await server.stop();
  }
});
