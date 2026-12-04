import { expect, test } from "@playwright/test";
import { trades } from "./data.mjs";
import { createBackend } from "./virtual-backend.mjs";
import { errors, open, settled, violations, workspaceOf } from "./harness.mjs";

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

const definition = { engine: "duckdb", table: "trades", columns: ["symbol", "desk", "quantity", "notional"] };

test("a table that stays on the server is windowed, grouped and sorted through the plugin's backend", async ({ page }) => {
  const { backend, stats, stop } = await createBackend();
  try {
    await open(page, { widget: "virtual", backend, values: { definition } });
    await settled(page);
    expect((await workspaceOf(page)).panels.main.table).toBe("trades");
    const flat = await rowsOf(page);
    expect(flat.size).toBe(trades.length);
    expect(flat.rows).toHaveLength(12);
    const grouped = await rowsOf(page, { group_by: ["desk"], columns: ["quantity", "notional"] });
    expect(grouped.size).toBe(5);
    expect(grouped.rows[0].__ROW_PATH__).toEqual([]);
    expect(grouped.rows[0].quantity).toBe(trades.reduce((total, row) => total + row.quantity, 0));
    const nested = await rowsOf(page, { group_by: ["desk", "side"], columns: ["quantity"] });
    expect(nested.size).toBe(1 + 4 + 8);
    const sorted = await rowsOf(page, { group_by: [], columns: ["trade_id", "notional"], sort: [["notional", "desc"]] });
    expect(sorted.rows[0].notional).toBe(Math.max(...trades.map((row) => row.notional)));
    const calls = await page.evaluate(() => window.__calls.filter((call) => call.name === "core:backend:call").map((call) => call.message));
    expect(calls.length).toBeGreaterThan(5);
    expect(calls.every((call) => call.route === "request" && call.args.engine === "duckdb" && /^[A-Za-z0-9-]{8,64}$/.test(call.args.session) && typeof call.args.messages === "string" && JSON.parse(call.args.messages).length >= 1)).toBe(true);
    expect(new Set(calls.map((call) => call.args.session)).size).toBe(1);
    expect(stats.maxConcurrent).toBe(1);
    expect(await page.evaluate(() => window.__calls.some((call) => ["core:data:query", "core:data:read"].includes(call.name)))).toBe(false);
    expect(await violations(page)).toEqual([]);
    expect(await errors(page)).toEqual([]);
    await page.screenshot({ path: ".results/virtual.png" });
  } finally {
    await stop();
  }
});

test("the schema and sizes the agent sees come from the backend, and closing the card closes the session", async ({ page }) => {
  const { backend, stats, stop } = await createBackend();
  try {
    await open(page, { widget: "virtual", backend, values: { definition: { engine: "duckdb", table: "trades" } } });
    await settled(page);
    const context = await page.evaluate(() => window.exports.copilotContext());
    expect(context.tables[0]).toMatchObject({ name: "trades", rows: trades.length });
    expect(context.tables[0].schema.notional).toBe("float");
    await page.evaluate(() => document.querySelector("perspective-viewer").restore({ group_by: ["desk"], columns: ["notional"], aggregates: { notional: "sum" } }));
    await settled(page);
    const rows = await page.evaluate(() => window.exports.copilotRows());
    const desks = [...new Set(trades.map((row) => row.desk))].sort();
    expect(rows.map((row) => row.desk).sort()).toEqual(desks);
    for (const row of rows) expect(row.notional).toBeCloseTo(trades.filter((trade) => trade.desk === row.desk).reduce((sum, trade) => sum + trade.notional, 0), 2);
    await page.evaluate(() => window.controller.abort());
    await expect.poll(() => stats.closed, { timeout: 10000 }).toBe(1);
  } finally {
    await stop();
  }
});
