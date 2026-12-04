import { expect, test } from "@playwright/test";
import { quotes, securities, trades } from "./data.mjs";
import { coloredPixels, consoleErrors, errors, notices, open, schemaOf, settled, sizeOf, violations, waitFor, workspaceOf } from "./harness.mjs";

const clean = async (page) => {
  expect(await violations(page)).toEqual([]);
  expect(await errors(page)).toEqual([]);
  expect(consoleErrors(page).filter((text) => /worker error/.test(text))).toEqual([]);
};

test("rows render in the datagrid and the schema is typed", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades } });
  const workspace = await workspaceOf(page);
  expect(Object.keys(workspace.panels)).toEqual(["main"]);
  expect(workspace.panels.main.table).toBe("data");
  expect(workspace.panels.main.plugin).toBe("Datagrid");
  const schema = await schemaOf(page, "data");
  expect(schema).toMatchObject({ trade_id: "integer", symbol: "string", price: "float", quantity: "integer", trade_date: "date", traded_at: "datetime" });
  expect(await sizeOf(page, "data")).toBe(trades.length);
  await page.screenshot({ path: ".results/table-datagrid.png" });
  await clean(page);
});

test("the definition gives the starting view and the user's change is saved to the view setting", async ({ page }) => {
  await open(page, {
    widget: "table",
    values: { data: trades, definition: { plugin: "Y Bar", group_by: ["desk"], columns: ["notional"], aggregates: { notional: "sum" } } },
  });
  expect((await workspaceOf(page)).panels.main).toMatchObject({ plugin: "Y Bar", group_by: ["desk"] });
  await page.screenshot({ path: ".results/table-chart.png" });
  await expect.poll(async () => coloredPixels(page, await page.locator("#root").screenshot()), { timeout: 20000, intervals: [500] }).toBeGreaterThan(5000);
  expect(await page.evaluate(() => window.model.values.config.view)).toBeUndefined();
  await page.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    await document.querySelector("perspective-viewer").restore({ group_by: ["side"] });
  });
  await waitFor(page, () => typeof window.model.values.config.view === "string");
  const saved = JSON.parse(await page.evaluate(() => window.model.values.config.view));
  expect(saved.panels.main.group_by).toEqual(["side"]);
  expect(await page.evaluate(() => window.__saved)).toBeGreaterThan(0);
  await clean(page);
});

test("a view written by the agent is applied, in the single-panel form too", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades } });
  await page.evaluate(() => {
    const view = { plugin: "Datagrid", group_by: ["symbol", "side"], columns: ["notional", "quantity"], sort: [["notional", "desc"]] };
    window.model.set("config", { view: JSON.stringify(view) });
  });
  await waitFor(page, async () => (await document.querySelector("perspective-viewer").saveWorkspace()).panels.main.group_by.length === 2);
  const panel = (await workspaceOf(page)).panels.main;
  expect(panel.group_by).toEqual(["symbol", "side"]);
  expect(panel.sort).toEqual([["notional", "desc"]]);
  await clean(page);
});

test("a chart's columns go in by slot name, reach the viewer in order and are saved by slot name, with no null", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades } });
  await page.evaluate(() => {
    const view = { plugin: "X/Y Scatter", columns: { "X Axis": "price", "Y Axis": "quantity", Size: "notional", Tooltip: ["desk", "side"] }, filter: [["desk", "is not null"]] };
    window.model.set("config", { view: JSON.stringify(view) });
  });
  await waitFor(page, async () => (await document.querySelector("perspective-viewer").saveWorkspace()).panels.main.plugin === "X/Y Scatter");
  const engine = (await workspaceOf(page)).panels.main;
  expect(engine.columns).toEqual(["price", "quantity", null, "notional", null, "desk", "side"]);
  expect(engine.filter.map((entry) => entry.slice(0, 2))).toEqual([["desk", "is not null"]]);
  expect(await notices(page)).toEqual([]);
  await page.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    await document.querySelector("perspective-viewer").restore({ sort: [["price", "desc"]] });
  });
  await waitFor(page, () => JSON.parse(window.model.values.config.view || "{}").panels?.main?.sort?.length === 1);
  const text = await page.evaluate(() => window.model.values.config.view);
  expect(text).not.toMatch(/[:,[]\s*null\b/);
  const saved = JSON.parse(text).panels.main;
  expect(saved.columns).toEqual({ "X Axis": "price", "Y Axis": "quantity", Size: "notional", Tooltip: ["desk", "side"] });
  expect(saved.filter).toEqual([["desk", "is not null"]]);
  await clean(page);
});

test("a chart's columns as a list of positions are refused with the slots it takes", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades } });
  await page.evaluate(() => window.model.set("config", { view: JSON.stringify({ plugin: "X/Y Scatter", columns: ["price", "quantity"] }) }));
  await waitFor(page, () => window.__calls.some((call) => call.name === "core:ui:notify" && call.message.level === "error"));
  const [notice] = (await notices(page)).filter((entry) => entry.level === "error");
  expect(notice.text).toContain("columns of X/Y Scatter is an object by slot (X Axis, Y Axis, Color, Size, Label, Tooltip)");
  expect((await workspaceOf(page)).panels.main.plugin).toBe("Datagrid");
  expect(await violations(page)).toEqual([]);
  expect(await errors(page)).toEqual([]);
});

test("an invalid view from the agent is reported and the card keeps working", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades } });
  await page.evaluate(() => {
    const view = { columns: ["margin"], expressions: { margin: '"no_such_column" * 2' } };
    window.model.set("config", { view: JSON.stringify(view) });
  });
  await waitFor(page, () => window.__calls.some((call) => call.name === "core:ui:notify" && call.message.level === "error"));
  const context = await page.evaluate(() => window.exports.copilotContext());
  expect(context.error).toMatch(/margin|no_such_column|could not be applied/i);
  expect(Object.keys((await workspaceOf(page)).panels)).toEqual(["main"]);
});

test("a refresh keeps the view, and a new column rebuilds the table without losing it", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades, definition: { group_by: ["desk"], columns: ["notional"] } } });
  await page.evaluate((rows) => window.model.push("data", rows.slice(0, 100)), trades);
  await waitFor(page, async () => {
    const viewer = document.querySelector("perspective-viewer");
    const [panel] = viewer.getPanelNames();
    if (!panel) return false;
    const table = await (await viewer.getClient({ panel })).open_table("data");
    return (await table.size()) === 100;
  });
  expect((await workspaceOf(page)).panels.main.group_by).toEqual(["desk"]);
  await page.evaluate((rows) => window.model.push("data", rows.map((row) => ({ ...row, venue: "XNYS" }))), trades);
  await waitFor(page, async () => {
    const viewer = document.querySelector("perspective-viewer");
    const [panel] = viewer.getPanelNames();
    if (!panel) return false;
    const table = await (await viewer.getClient({ panel })).open_table("data");
    return "venue" in (await table.schema());
  });
  await settled(page);
  expect((await workspaceOf(page)).panels.main.group_by).toEqual(["desk"]);
  expect(await sizeOf(page, "data")).toBe(trades.length);
  await clean(page);
});

test("several tables and a join, each panel bound to its own", async ({ page }) => {
  const data = {
    tables: { trades: { rows: trades, index: "trade_id", schema: { notional: "float", price: "float" } }, securities: { rows: securities } },
    joins: [{ name: "trades_securities", left: "trades", right: "securities", on: "symbol", join_type: "left" }],
  };
  await open(page, { widget: "table", values: { data, definition: { table: "trades_securities", group_by: ["sector"], columns: ["notional"] } } });
  const workspace = await workspaceOf(page);
  expect(workspace.panels.main.table).toBe("trades_securities");
  const schema = await schemaOf(page, "trades_securities");
  expect(schema).toMatchObject({ sector: "string", notional: "float", exchange: "string" });
  expect(await sizeOf(page, "trades_securities")).toBe(trades.length);
  await page.evaluate(async () => {
    const viewer = document.querySelector("perspective-viewer");
    await viewer.restoreWorkspace({
      panels: { a: { table: "trades", plugin: "Datagrid" }, b: { table: "securities", plugin: "Datagrid" } },
      layout: { type: "split-layout", orientation: "horizontal", sizes: [0.5, 0.5], children: [{ type: "tab-layout", tabs: ["a"] }, { type: "tab-layout", tabs: ["b"] }] },
    });
  });
  const two = await workspaceOf(page);
  expect(Object.values(two.panels).map((panel) => panel.table).sort()).toEqual(["securities", "trades"]);
  await page.screenshot({ path: ".results/table-two-panels.png" });
  await clean(page);
});

test("exports and the agent's context describe what the card shows", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades, definition: { group_by: ["desk"], columns: ["notional"] } } });
  const options = await page.evaluate(() => window.exports.exportOptions());
  expect(options.map((option) => option.id)).toEqual(expect.arrayContaining(["csv", "json", "arrow", "html", "config"]));
  const csv = await page.evaluate(() => window.exports.exportData("csv"));
  expect(String(csv)).toContain("notional");
  const context = await page.evaluate(() => window.exports.copilotContext());
  expect(context.tables[0]).toMatchObject({ name: "data", rows: trades.length });
  expect(context.tables[0].sample).toHaveLength(5);
  expect(context.panels[0]).toMatchObject({ id: "main", table: "data" });
  expect(context.tables[0].sample[0].traded_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  const rows = await page.evaluate(() => window.exports.copilotRows());
  expect(rows).toHaveLength(trades.length);
  expect(rows.map((row) => row.trade_id).sort()).toEqual(trades.map((row) => row.trade_id).sort());
  expect(rows[0].trade_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(rows[0].traded_at).toMatch(/Z$/);
  await clean(page);
});

test("a view that cannot be drawn leaves the card on its definition, with nothing of the refused view", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades, definition: { plugin: "Datagrid", columns: ["symbol", "notional"] } } });
  await page.evaluate(() => window.model.set("config", { view: JSON.stringify({ group_by: ["desk"], columns: ["notional"], aggregates: { notional: "avg" } }) }));
  await waitFor(page, async () => JSON.stringify((await document.querySelector("perspective-viewer").saveWorkspace()).panels.main.group_by) === '["desk"]');
  await page.evaluate(() => window.model.set("config", { view: JSON.stringify({ plugin: "No such chart", group_by: ["side"], aggregates: { notional: "sum" } }) }));
  await waitFor(page, async () => (await document.querySelector("perspective-viewer").saveWorkspace()).panels.main.group_by.length === 0, null, 20000);
  const panel = (await workspaceOf(page)).panels.main;
  expect(panel).toMatchObject({ plugin: "Datagrid", columns: ["symbol", "notional"], group_by: [], aggregates: {} });
  expect((await notices(page)).some((notice) => notice.level === "error")).toBe(true);
});

test("a view written while the card is still loading is the view it shows once it loads", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades, definition: { plugin: "Datagrid" } }, hidden: true });
  await page.evaluate(() => window.model.set("config", { view: JSON.stringify({ plugin: "Y Bar", group_by: ["desk"], columns: ["notional"] }) }));
  await page.waitForTimeout(500);
  await page.evaluate(() => Object.assign(document.getElementById("root").style, { width: "1100px", height: "700px" }));
  await waitFor(page, async () => {
    const viewer = document.querySelector("perspective-viewer");
    const saved = viewer ? await viewer.saveWorkspace().catch(() => null) : null;
    return saved?.panels?.main?.plugin === "Y Bar";
  }, null, 30000);
  expect((await workspaceOf(page)).panels.main).toMatchObject({ plugin: "Y Bar", group_by: ["desk"] });
});

test("the theme tokens reach the viewer", async ({ page }) => {
  await open(page, { widget: "table", values: { data: quotes(0), theme: { mode: "dark", tokens: { card: "#101820", "card-foreground": "#f2f5fa", "brand-main": "#ff7a00", "font-family": "Georgia, serif" } } } });
  const style = await page.evaluate(() => {
    const viewer = document.querySelector("perspective-viewer");
    return { background: viewer.style.getPropertyValue("--psp--background-color"), font: viewer.style.fontFamily };
  });
  expect(style.background).toBe("#101820");
  expect(style.font).toContain("Georgia");
});

test("an artifact's rows and view become the card", async ({ page }) => {
  const rows = trades.slice(0, 60).map(({ desk, notional, side }) => ({ desk, notional, side }));
  await open(page, { widget: "table", values: { data: { title: "Notional by desk", rows, schema: { notional: "float" }, view: { plugin: "Y Bar", group_by: ["desk"], columns: ["notional"] } } } });
  const panel = (await workspaceOf(page)).panels.main;
  expect(panel).toMatchObject({ plugin: "Y Bar", group_by: ["desk"], title: "Notional by desk" });
  expect(await sizeOf(page, "data")).toBe(60);
});

test("the card's actions work", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades.slice(0, 50), definition: { group_by: ["desk"], columns: ["notional"] } } });
  const act = (id) => page.evaluate((action) => window.model.message({ kind: "workspace-event", name: "action", id: action }), id);
  await act("static");
  await waitFor(page, () => window.__calls.some((call) => call.name === "core:dashboard:add-widget"));
  const added = await page.evaluate(() => window.__calls.find((call) => call.name === "core:dashboard:add-widget").message);
  expect(added.widget).toBe("table");
  expect(added.data.tables.data.rows).toHaveLength(50);
  expect(added.data.view).toMatchObject({ table: "data", group_by: ["desk"] });
  await act("copy-csv");
  await waitFor(page, () => window.__calls.some((call) => call.name === "core:clipboard:write"));
  expect(await page.evaluate(() => window.__calls.find((call) => call.name === "core:clipboard:write").message.text)).toContain("notional");
  await page.evaluate(() => window.model.set("config", { view: JSON.stringify({ group_by: ["side"], columns: ["notional"] }) }));
  await settled(page);
  await act("reset");
  await waitFor(page, async () => (await document.querySelector("perspective-viewer").saveWorkspace()).panels.main?.group_by?.[0] === "desk");
  expect(await page.evaluate(() => window.model.values.config.view)).toBe("");
  await clean(page);
});

test("a saved view of this release passes through the migration, one of a newer release is refused", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades, definition: { group_by: ["desk"], columns: ["notional"] } } });
  const saved = await workspaceOf(page);
  await page.evaluate((view) => window.model.set("config", { view: JSON.stringify({ ...view, panels: { main: { ...view.panels.main, group_by: ["side"] } } }) }), saved);
  await waitFor(page, async () => (await document.querySelector("perspective-viewer").saveWorkspace()).panels.main?.group_by?.[0] === "side");
  expect(await notices(page)).toEqual([]);
  await page.evaluate((view) => window.model.set("config", { view: JSON.stringify({ ...view, version: "99.0.0" }) }), saved);
  await waitFor(page, () => window.__calls.some((call) => call.name === "core:ui:notify" && /upgraded/.test(call.message.text)));
  expect((await workspaceOf(page)).panels.main).toBeDefined();
});

test("a virtual card switched to its rows shows a plain grid of the rows and keeps the saved view", async ({ page }) => {
  const saved = JSON.stringify({ panels: { main: { table: "data.ticks", plugin: "Y Bar", group_by: ["symbol"] } } });
  await open(page, {
    widget: "virtual",
    values: {
      data: trades,
      definition: { engine: "duckdb", table: "data.ticks", plugin: "Y Bar", columns: ["notional"], pageSize: 500 },
      config: { view: saved },
    },
  });
  expect((await workspaceOf(page)).panels.main).toMatchObject({ table: "data", plugin: "Datagrid" });
  expect(await sizeOf(page, "data")).toBe(trades.length);
  expect(await notices(page)).toEqual([]);
  await page.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    await document.querySelector("perspective-viewer").restore({ group_by: ["side"] });
  });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.model.values.config.view)).toBe(saved);
  await clean(page);
});

test("a table card with a multi-table definition switched to its rows shows them in a grid", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades, definition: { table: "trades_by_security", plugin: "Y Bar", group_by: ["sector"], columns: ["notional"] } } });
  expect((await workspaceOf(page)).panels.main).toMatchObject({ table: "data", plugin: "Datagrid" });
  expect(await notices(page)).toEqual([]);
  await clean(page);
});
