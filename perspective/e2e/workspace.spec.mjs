import { expect, test } from "@playwright/test";
import { coloredPixels } from "./harness.mjs";

const BASE = process.env.E2E_EXAMPLE_BACKEND;
const EMAIL = process.env.E2E_USER_EMAIL;
const PASSWORD = process.env.E2E_USER_PASSWORD;
const API_URL = process.env.E2E_API_URL ?? "http://localhost:8000";
const BACKEND_HOST = process.env.E2E_BACKEND_HOST ?? "host.docker.internal";
const BACKEND_PORT = Number(process.env.E2E_BACKEND_PORT ?? 7810);
const BACKEND_NAME = "E2E Perspective";
const DUCKDB_NAME = "E2E DuckDB";
const DUCKDB_URL = process.env.E2E_DUCKDB_URL;
const CLICKHOUSE_NAME = "E2E ClickHouse";
const CLICKHOUSE_URL = process.env.E2E_CLICKHOUSE_URL;
const CLICKHOUSE_USER = process.env.E2E_CLICKHOUSE_USER ?? "default";
const CLICKHOUSE_PASSWORD = process.env.E2E_CLICKHOUSE_PASSWORD ?? "";
const PLUGIN = "perspective";

test.skip(!(BASE && EMAIL && PASSWORD && CLICKHOUSE_URL && DUCKDB_URL), "set E2E_EXAMPLE_BACKEND, E2E_DUCKDB_URL, E2E_CLICKHOUSE_URL, E2E_USER_EMAIL and E2E_USER_PASSWORD (an administrator of the stack under test, with the plugin approved, enabled and its backend running)");

const CARDS = { trades: "Trades by sector", desks: "Notional by desk", quotes: "Live watchlist", blotter: "Trade blotter", orders: "Live order flow" };
const SERVER = "Trades on a Perspective server";
const TICKS = { DuckDB: "Tick history, in DuckDB", ClickHouse: "Tick history, in ClickHouse" };
const frameSelector = (name) => `iframe[title="${name} (Perspective)"]`;

let stack;
const workerErrors = [];

async function closeAgent(page) {
  const agent = page.getByRole("button", { name: "Close Agent" });
  await agent.waitFor({ state: "visible", timeout: 4000 }).catch(() => undefined);
  if (await agent.isVisible().catch(() => false)) await agent.click({ force: true, timeout: 5000 });
  await page.waitForTimeout(600);
}

async function prepare(browser, project, cards, { clickhouseAccess = true, workspaceTools = false } = {}) {
  const context = await browser.newContext({ baseURL: project.use.baseURL ?? process.env.E2E_BASE_URL ?? "http://localhost:1420", viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByPlaceholder("Email address").fill(EMAIL);
  await page.getByPlaceholder("Enter your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login" }).click();
  await page.waitForURL(/\/app/, { timeout: 30000 });
  await page.goto("/robots.txt");
  const call = async (method, path, data) => {
    const url = new URL(path, API_URL).toString();
    const answer = await page.evaluate(
      async (request) => {
        const response = await fetch(request.url, {
          method: request.method,
          credentials: "include",
          headers: { "X-Workspace-Client": "web", ...(request.body === undefined ? {} : { "Content-Type": "application/json" }) },
          body: request.body,
        });
        return { status: response.status, text: await response.text() };
      },
      { url, method, body: data === undefined ? undefined : JSON.stringify(data) },
    );
    expect(answer.status, `${method} ${path}: ${answer.text}`).toBeLessThan(300);
    return answer.text ? JSON.parse(answer.text) : null;
  };
  const plugin = await call("GET", `/plugins/${PLUGIN}`);
  expect(plugin.status, "the Perspective plugin is approved and enabled on this stack").toBe("enabled");
  const entityUuid = (await call("GET", "/entity/entity")).items[0].uuid;
  const roles = await call("GET", "/admin/role");
  for (const role of Array.isArray(roles) ? roles : (roles?.items ?? [])) {
    if (role.name !== "E2E Perspective") continue;
    await call("DELETE", `/admin/role/${role.uuid}`);
    await page.waitForTimeout(1100);
  }
  const existing = await call("GET", `/entity/data-backends/${entityUuid}`);
  for (const name of [BACKEND_NAME, DUCKDB_NAME, CLICKHOUSE_NAME]) if (existing.some((item) => item.name === name)) await call("DELETE", `/entity/data-backends/${entityUuid}/${encodeURIComponent(name)}`);
  const roleUuid = crypto.randomUUID();
  await call("POST", "/admin/role", { uuid: roleUuid, name: "E2E Perspective", description: "E2E Perspective", users: [EMAIL] });
  await call("PUT", `/admin/role/${roleUuid}/plugin-access`, { grants: [{ plugin_id: PLUGIN, widget_id: "*" }] });
  await call("POST", `/entity/data-backends/${entityUuid}`, { name: BACKEND_NAME, url: `http://${BACKEND_HOST}:${BACKEND_PORT}` });
  await call("POST", `/entity/data-backends/${entityUuid}`, { name: DUCKDB_NAME, url: DUCKDB_URL });
  await call("POST", `/entity/data-backends/${entityUuid}`, {
    name: CLICKHOUSE_NAME,
    url: CLICKHOUSE_URL,
    endpointHeaders: [
      { key: "X-ClickHouse-User", value: CLICKHOUSE_USER, location: "headers" },
      { key: "X-ClickHouse-Key", value: CLICKHOUSE_PASSWORD, location: "headers" },
    ],
  });
  const backends = await call("GET", `/entity/data-backends/${entityUuid}`);
  const uuid = backends.find((item) => item.name === BACKEND_NAME).uuid;
  const duckdb = backends.find((item) => item.name === DUCKDB_NAME).uuid;
  const clickhouse = backends.find((item) => item.name === CLICKHOUSE_NAME).uuid;
  await call("PUT", `/admin/plugins/${PLUGIN}`, { data_sources: { duckdb, clickhouse } });
  const widgets = ["perspective_trades", "perspective_desks", "perspective_blotter", "perspective_selected", "perspective_quotes", "perspective_ticks", "perspective_ticks_clickhouse", "perspective_orders", "perspective_server"];
  await call("PUT", `/admin/role-permissions/${roleUuid}`, [
    { uuid, type: "backend", category: "data-connectors", access: "access", widgets: widgets.map((widgetId) => ({ widgetId, access: "access" })) },
    { uuid: duckdb, type: "backend", category: "data-connectors", access: "access", widgets: [] },
    ...(clickhouseAccess ? [{ uuid: clickhouse, type: "backend", category: "data-connectors", access: "access", widgets: [] }] : []),
  ]);
  if (workspaceTools) {
    const { url } = await call("GET", "/app/workspace-tools");
    await call("PUT", `/admin/role/${roleUuid}/copilot-access`, { models: [], mcp: [{ server_url: url, tool_name: "*" }] });
  }
  await page.goto("/app");
  await page.waitForLoadState("domcontentloaded");
  await page.locator("#tabs").getByRole("button").first().click();
  await page.getByRole("button", { name: /New Dashboard/ }).click();
  await page.waitForURL(/\/app\/[a-f0-9-]+/, { timeout: 15000 });
  const dashboardId = new URL(page.url()).pathname.split("/").pop();
  await closeAgent(page);
  for (const name of Object.values(cards)) {
    const toolbar = page.getByTestId("dashboard-toolbar-add-widget-button");
    if (await toolbar.count()) await toolbar.click();
    else await page.getByRole("button", { name: "Add widgets" }).click();
    const menu = page.getByRole("dialog");
    await menu.getByPlaceholder("Search for widgets").fill(name);
    await menu.getByText(name, { exact: true }).first().click();
    await menu.getByRole("button", { name: "Add widgets" }).click();
    await expect(menu).toBeHidden();
  }
  const teardown = async () => {
    try {
      if (dashboardId) {
        await page.keyboard.press("Escape");
        const tab = page.locator(`#tab-${dashboardId}`);
        await tab.click({ button: "right" });
        await page.getByRole("menuitem", { name: "Delete" }).click();
        const confirm = page.getByRole("button", { name: "Yes, delete" });
        await expect(async () => {
          if (await confirm.isVisible()) await confirm.click();
          await expect(tab).toHaveCount(0, { timeout: 500 });
        }).toPass({ timeout: 10000 });
      }
    } finally {
      await call("PUT", `/admin/plugins/${PLUGIN}`, { data_sources: { duckdb: null, clickhouse: null } }).catch(() => undefined);
      await call("DELETE", `/entity/data-backends/${entityUuid}/${encodeURIComponent(CLICKHOUSE_NAME)}`).catch(() => undefined);
      await call("DELETE", `/entity/data-backends/${entityUuid}/${encodeURIComponent(DUCKDB_NAME)}`).catch(() => undefined);
      await call("DELETE", `/entity/data-backends/${entityUuid}/${encodeURIComponent(BACKEND_NAME)}`).catch(() => undefined);
      await call("DELETE", `/admin/role/${roleUuid}`).catch(() => undefined);
      await context.close();
    }
  };
  return { page, teardown };
}

async function frameOf(page, name) {
  const card = page.locator(`.react-grid-item ${frameSelector(name)}`);
  let step = 0;
  let frame;
  await expect(async () => {
    if ((await card.count()) !== 1) {
      await page.mouse.move(278, 500);
      await page.mouse.wheel(0, step % 40 === 0 ? -60000 : 900);
      step += 1;
      throw new Error("the card is not on the page yet");
    }
    await card.scrollIntoViewIfNeeded({ timeout: 3000 });
    frame = await (await card.elementHandle({ timeout: 3000 })).contentFrame();
    if (!frame) throw new Error("the card has no frame yet");
  }).toPass({ timeout: 90000, intervals: [250, 400] });
  return frame;
}

async function inFrame(page, name, run, argument) {
  const frame = await frameOf(page, name);
  return frame.evaluate(run, argument);
}

async function paintedPixels(page, name) {
  await frameOf(page, name);
  return coloredPixels(page, await page.locator(`.react-grid-item ${frameSelector(name)}`).screenshot({ timeout: 5000 }));
}

const workspaceOf = (page, name) =>
  inFrame(page, name, async () => {
    const viewer = document.querySelector("perspective-viewer");
    return viewer ? viewer.saveWorkspace().catch(() => null) : null;
  }).catch(() => null);

async function ready(page, name) {
  await expect
    .poll(async () => Object.keys((await workspaceOf(page, name))?.panels ?? {}).length, { timeout: 120000, intervals: [700] })
    .toBeGreaterThan(0);
}

const setup = (cards, options) => {
  test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(300000);
    stack = await prepare(browser, testInfo.project, cards, options);
    stack.page.on("console", (message) => {
      if (message.type() === "error" && /worker error/.test(message.text())) workerErrors.push(message.text());
    });
  });

  test.afterAll(async () => {
    test.setTimeout(120000);
    await stack?.teardown();
    stack = undefined;
  });
};

test.describe.serial("a dashboard of the table, streaming and order flow cards", () => {
  setup(CARDS);
  test("the cards render in their frames with the engine under the policy", async () => {
    const { page } = stack;
    await ready(page, CARDS.trades);
    expect((await workspaceOf(page, CARDS.trades)).panels.main).toMatchObject({ table: "trades_by_security", group_by: ["sector", "symbol"], plugin: "Datagrid" });
    await ready(page, CARDS.desks);
    expect((await workspaceOf(page, CARDS.desks)).panels.main).toMatchObject({ table: "trades", plugin: "Y Bar", group_by: ["desk"], split_by: ["side"] });
    await ready(page, CARDS.blotter);
    expect((await workspaceOf(page, CARDS.blotter)).panels.main.expressions).toEqual({ fee: '"notional" * 0.0001' });
    await expect
      .poll(async () => paintedPixels(page, CARDS.desks), { timeout: 40000, intervals: [700] })
      .toBeGreaterThan(5000);
    expect(workerErrors).toEqual([]);
    await page.screenshot({ path: ".results/workspace-dashboard.png" });
  });

  test("the watchlist ticks and shows its status", async () => {
    const { page } = stack;
    await ready(page, CARDS.quotes);
    const status = async () => (await (await frameOf(page, CARDS.quotes)).locator(".psp-status").textContent().catch(() => "")) ?? "";
    await expect.poll(status, { timeout: 60000, intervals: [1000] }).toBe("Live");
    const volume = () =>
      inFrame(page, CARDS.quotes, async () => {
        const viewer = document.querySelector("perspective-viewer");
        const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
        const view = await (await client.open_table("data")).view();
        try {
          return (await view.to_json()).reduce((total, row) => total + row.volume, 0);
        } finally {
          await view.delete();
        }
      }).catch(() => 0);
    const first = await volume();
    await expect.poll(volume, { timeout: 30000, intervals: [1000] }).toBeGreaterThan(first);
  });

  test("a change in the sidebar's view is saved with the dashboard and survives a reload", async () => {
    const { page } = stack;
    await ready(page, CARDS.desks);
    await page.waitForTimeout(1500);
    await inFrame(page, CARDS.desks, async () => {
      await document.querySelector("perspective-viewer").restore({ group_by: ["symbol"], split_by: [] });
    });
    await page.waitForTimeout(5000);
    await page.reload();
    await ready(page, CARDS.desks);
    await expect.poll(async () => (await workspaceOf(page, CARDS.desks))?.panels.main.group_by, { timeout: 40000, intervals: [1000] }).toEqual(["symbol"]);
  });

  test("the order flow holds two tables, and panels over both follow the live feed", async () => {
    const { page } = stack;
    await ready(page, CARDS.orders);
    await expect.poll(async () => ((await (await frameOf(page, CARDS.orders)).locator(".psp-status").textContent().catch(() => "")) ?? "").trim(), { timeout: 60000, intervals: [1000] }).toBe("Live");
    const arrange = async () => {
      try {
        return await inFrame(page, CARDS.orders, async () => {
          const viewer = document.querySelector("perspective-viewer");
          await viewer.restoreWorkspace({
            panels: {
              blotter: { table: "orders", title: "Orders", plugin: "Datagrid", columns: ["symbol", "side", "filled", "status"] },
              flow: { table: "executions", title: "Executions", plugin: "Y Bar", group_by: ["symbol"], columns: ["shares"] },
            },
            layout: {
              type: "split-layout",
              orientation: "horizontal",
              sizes: [0.5, 0.5],
              children: [
                { type: "tab-layout", tabs: ["blotter"] },
                { type: "tab-layout", tabs: ["flow"] },
              ],
            },
          });
          const saved = await viewer.saveWorkspace();
          return Object.values(saved.panels).map((panel) => panel.table).sort();
        });
      } catch {
        return [];
      }
    };
    await page.waitForTimeout(5000);
    await expect.poll(arrange, { timeout: 60000, intervals: [3000] }).toEqual(["executions", "orders"]);
    const state = () =>
      inFrame(page, CARDS.orders, async () => {
        const viewer = document.querySelector("perspective-viewer");
        const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
        const orders = await client.open_table("orders");
        const executions = await client.open_table("executions");
        const view = await executions.view({ columns: ["exec_id"], sort: [["exec_id", "desc"]] });
        try {
          return { orders: await orders.size(), executions: await executions.size(), newest: (await view.to_json({ end_row: 1 }))[0].exec_id };
        } finally {
          await view.delete();
        }
      });
    const first = await state();
    expect(first.orders).toBeGreaterThan(19000);
    expect(first.executions).toBe(20000);
    await expect.poll(async () => (await state()).newest, { timeout: 30000, intervals: [1000] }).toBeGreaterThan(first.newest);
    expect((await state()).executions).toBe(20000);
    await expect
      .poll(async () => paintedPixels(page, CARDS.orders), { timeout: 40000, intervals: [700] })
      .toBeGreaterThan(5000);
  });

  test("the cards are still there after everything", async () => {
    const { page } = stack;
    for (const name of Object.values(CARDS)) await ready(page, name);
    await page.screenshot({ path: ".results/workspace-after.png" });
  });
});

for (const [source, name] of Object.entries(TICKS)) {
  test.describe.serial(`the tick history in ${source}`, () => {
    setup({ [source]: name });
    test("the tick history stays on the server and groups there", async () => {
      const { page } = stack;
      await ready(page, name);
      const read = async (next) => {
        for (let attempt = 1; ; attempt += 1) {
          try {
            return await inFrame(
              page,
              name,
              async (config) => {
                const viewer = document.querySelector("perspective-viewer");
                if (config) await viewer.restore(config);
                const view = await viewer.getView({ mode: "clone" });
                try {
                  return { rows: await view.to_json({ end_row: 6 }), size: await view.num_rows() };
                } finally {
                  await view.delete();
                }
              },
              next,
            );
          } catch (error) {
            if (attempt >= 20 || !/No panel named|Panel disposed|No `Table` set|Frame was detached|Execution context was destroyed|Cannot create a panel without/.test(String(error))) throw error;
            await page.waitForTimeout(1500);
          }
        }
      };
      await expect.poll(async () => (await read()).size, { timeout: 60000, intervals: [1000] }).toBe(2000000);
      const grouped = await read({ group_by: ["symbol"], columns: ["notional"], sort: [] });
      expect(grouped.size).toBeGreaterThan(1);
      expect(grouped.size).toBeLessThan(50);
      expect(Object.keys(grouped.rows[0])).toContain("notional");
      const filtered = await read({ group_by: [], columns: ["symbol", "price"], filter: [["symbol", "==", grouped.rows[1]["symbol (Group by 1)"] ?? "AAPL"]] });
      expect(filtered.size).toBeLessThan(2000000);
      const limited = await inFrame(page, name, async () => {
        const viewer = document.querySelector("perspective-viewer");
        const workspace = await viewer.saveWorkspace();
        const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
        const table = await client.open_table(workspace.panels.main.table);
        const features = await table.get_features();
        const view = await table.view({ columns: ["tick_id"] });
        try {
          return { modes: features.group_rollup_mode, expressions: features.expressions, groupBy: features.group_by, rows: (await view.to_json({ start_row: 0, end_row: 5000 })).length };
        } finally {
          await view.delete();
        }
      });
      expect(limited).toEqual({ modes: ["rollup", "flat"], expressions: true, groupBy: true, rows: 500 });
    });
  });
}

test.describe.serial("a Perspective server that the organization runs", () => {
  setup({ Server: SERVER });
  test("its table is shown through Perspective's own client over a WebSocket and takes new trades live", async () => {
    const { page } = stack;
    await ready(page, SERVER);
    expect((await workspaceOf(page, SERVER)).panels.main).toMatchObject({ table: "trades", plugin: "Datagrid" });
    const size = () =>
      inFrame(page, SERVER, async () => {
        const viewer = document.querySelector("perspective-viewer");
        const view = await viewer.getView({ mode: "clone" });
        try {
          return await view.num_rows();
        } finally {
          await view.delete();
        }
      });
    const first = await size();
    expect(first).toBeGreaterThanOrEqual(400);
    await expect.poll(size, { timeout: 30000, intervals: [1000] }).toBeGreaterThan(first);
    await expect.poll(() => inFrame(page, SERVER, () => document.querySelector(".psp-status")?.textContent), { timeout: 10000 }).toBe("Live");
    await page.screenshot({ path: ".results/workspace-server.png" });
  });
});

test.describe.serial("a role that does not grant the backend that a data source is mapped to", () => {
  setup({ ClickHouse: TICKS.ClickHouse }, { clickhouseAccess: false });

  test("reads nothing from it, although the plugin is approved and the data source is mapped", async () => {
    const { page } = stack;
    await expect(page.getByText(/may not read this data source/).first()).toBeVisible({ timeout: 90000 });
    expect(await page.locator(frameSelector(TICKS.ClickHouse)).count()).toBe(0);
  });
});

const ROWS_CARDS = { trades: CARDS.trades, orders: CARDS.orders, server: SERVER, ticks: TICKS.DuckDB };
const ROWS_WIDGETS = { trades: "perspective_trades", orders: "perspective_orders", server: "perspective_server", ticks: "perspective_ticks" };
const WEB_ORIGIN = process.env.E2E_BASE_URL ?? "http://localhost:1420";
const TRADE_COUNT = 400;

async function mcp(token) {
  let session = null;
  let id = 0;
  const post = async (body) => {
    const response = await fetch(new URL("/mcp", API_URL), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: WEB_ORIGIN,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify(body),
    });
    session = response.headers.get("mcp-session-id") ?? session;
    const text = await response.text();
    expect(response.status, text).toBeLessThan(300);
    if (!text) return null;
    if (!(response.headers.get("content-type") ?? "").includes("event-stream")) return JSON.parse(text);
    const messages = text.split("\n").filter((line) => line.startsWith("data:")).map((line) => JSON.parse(line.slice(5)));
    return messages.find((message) => message.id === body.id) ?? messages.at(-1);
  };
  await post({ jsonrpc: "2.0", id: ++id, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } });
  await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  return async (name, args) => {
    const answer = await post({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } });
    expect(answer.error, JSON.stringify(answer.error)).toBeUndefined();
    const text = answer.result.content.map((part) => part.text ?? "").join("");
    return { structured: answer.result.structuredContent, text, parsed: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };
}

async function companion(page, name) {
  await page.locator("button.ws-icon-btn-v2[aria-haspopup='menu']").first().click();
  await page.getByTestId("mcp-companion").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("switch").click();
  await expect(dialog.getByText("Connected", { exact: true })).toBeVisible({ timeout: 30000 });
  const created = await page.evaluate(
    async ({ api, name }) => {
      const response = await fetch(new URL("/app/workspace-mcp/tokens", api), {
        method: "POST",
        credentials: "include",
        headers: { "X-Workspace-Client": "web", "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      return { status: response.status, body: await response.json() };
    },
    { api: API_URL, name },
  );
  expect(created.status, JSON.stringify(created.body)).toBeLessThan(300);
  await page.keyboard.press("Escape");
  const call = await mcp(created.body.token);
  const close = () =>
    page.evaluate(
      async ({ api, uuid }) => fetch(new URL(`/app/workspace-mcp/tokens/${uuid}`, api), { method: "DELETE", credentials: "include", headers: { "X-Workspace-Client": "web" } }),
      { api: API_URL, uuid: created.body.uuid },
    );
  return { call, close };
}

const resultOf = (result) => result.structured ?? result.parsed;
const contentOf = (result) => resultOf(result)?.data?.[0]?.items?.[0]?.content;

async function uuidsOnDashboard(call) {
  const read = resultOf(await call("manage_dashboard", { operation: "read" }));
  return Object.fromEntries(read.data.dashboard.tabs.flatMap((tab) => tab.widgets).map((widget) => [widget.name, widget.widget_uuid]));
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

test.describe.serial("the MCP companion reads each card's rows from the card", () => {
  setup(ROWS_CARDS);

  test("get_widget_data gets every kind of card's rows, as the card holds them", async () => {
    const { page } = stack;
    await page.setViewportSize({ width: 1600, height: 4400 });
    for (const name of Object.values(ROWS_CARDS)) if (name !== ROWS_CARDS.ticks) await ready(page, name);
    await ready(page, ROWS_CARDS.ticks);
    const { call, close } = await companion(page, "E2E Perspective rows");
    try {
      const uuids = await uuidsOnDashboard(call);
      const rowsOf = async (key) => {
        const read = await call("get_widget_data", { origin: BACKEND_NAME, widget_id: ROWS_WIDGETS[key], widget_uuid: uuids[ROWS_CARDS[key]], data_args: {} });
        const rows = contentOf(read);
        expect(Array.isArray(rows), `${key} answers a list: ${read.text.slice(0, 400)}`).toBe(true);
        return rows;
      };
      const trades = await rowsOf("trades");
      expect(trades).toHaveLength(TRADE_COUNT);
      expect(Object.keys(trades[0])).toEqual(expect.arrayContaining(["trade_id", "symbol", "sector", "notional"]));
      expect(trades[0].traded_at).toMatch(ISO_TIME);
      const orders = await rowsOf("orders");
      expect(orders.length).toBeGreaterThan(10000);
      expect(Object.keys(orders[0])).toEqual(expect.arrayContaining(["order_id", "status", "filled"]));
      const server = await rowsOf("server");
      expect(server.length).toBeGreaterThanOrEqual(TRADE_COUNT);
      expect(server[0].traded_at).toMatch(ISO_TIME);
      const ticks = await rowsOf("ticks");
      expect(ticks.length).toBeGreaterThan(0);
      expect(ticks.length, "a virtual card gives its view, not its two million rows").toBeLessThanOrEqual(500);
      expect(ticks[0].traded_at).toMatch(ISO_TIME);
    } finally {
      await close();
    }
  });
});

const AGENT_URL = process.env.E2E_AGENT_URL;

function eventsOf(text) {
  return text
    .split(/\n\n+/)
    .map((block) => {
      const name = block.match(/^event: (.+)$/m)?.[1];
      const data = block.match(/^data: (.+)$/m)?.[1];
      if (!name || !data) return null;
      try {
        return { name, data: JSON.parse(data) };
      } catch {
        return { name, data };
      }
    })
    .filter(Boolean);
}

const SCALES = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, mn: 1e6, billion: 1e9, b: 1e9, bn: 1e9 };

function numbersIn(text) {
  return [...text.replace(/\*\*/g, "").matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(thousand|million|billion|bn|mn|[kmb])?\b/gi)].map(([, digits, unit]) => Number(digits.replace(/,/g, "")) * (unit ? SCALES[unit.toLowerCase()] : 1));
}

const near = (text, expected, tolerance) => numbersIn(text).some((value) => Math.abs(value - expected) <= Math.abs(expected) * tolerance);

const captures = new WeakMap();

async function captureAgent(page) {
  if (captures.has(page)) return captures.get(page);
  const sink = { replies: null };
  await page.route(new URL("/v1/query", AGENT_URL).toString(), async (route) => {
    const response = await route.fetch({ timeout: 300000 });
    const body = await response.text();
    if (sink.replies) {
      let last = null;
      try {
        last = route.request().postDataJSON()?.messages?.at(-1) ?? null;
      } catch {}
      sink.replies.push({ events: eventsOf(body), last });
    }
    await route.fulfill({ response, body });
  });
  captures.set(page, sink);
  return sink;
}

async function askOnce(page, question) {
  const sink = await captureAgent(page);
  sink.replies = [];
  const answers = [];
  const results = [];
  const collect = () => {
    for (const reply of sink.replies.splice(0)) {
      answers.push(reply.events);
      if (reply.last?.role === "tool") results.push(`${reply.last.function}: ${JSON.stringify(reply.last.data ?? reply.last.content).slice(0, 1500)}`);
    }
  };
  const box = page.getByPlaceholder("Ask a question", { exact: false });
  await box.fill(question);
  await box.press("Enter");
  const finished = () => (collect(), answers).some((events) => events.some((event) => event.name === "copilotStatusUpdate" && event.data.eventType === "ERROR") || (events.some((event) => event.name === "copilotMessageChunk") && !events.some((event) => event.name === "copilotFunctionCall")));
  const report = () => {
    const events = answers.flat();
    const reply = {
      answer: events.filter((event) => event.name === "copilotMessageChunk").map((event) => event.data.delta ?? "").join(""),
      statuses: events.filter((event) => event.name === "copilotStatusUpdate").map((event) => event.data.message),
      calls: events.filter((event) => event.name === "copilotFunctionCall").map((event) => `${event.data.function}(${JSON.stringify(event.data.input_arguments).slice(0, 4000)})`),
      cited: events.filter((event) => event.name === "copilotCitationCollection").flatMap((event) => event.data.citations.map((citation) => citation.source_info?.name)),
      errors: events.filter((event) => event.name === "copilotStatusUpdate" && event.data.eventType === "ERROR").map((event) => event.data.message),
      artifacts: events.filter((event) => /artifact/i.test(event.name)).map((event) => event.data),
    };
    console.log(`AGENT ${question}\n  calls=${JSON.stringify(reply.calls)}\n  results=${JSON.stringify(results)}\n  statuses=${JSON.stringify(reply.statuses)} cited=${JSON.stringify(reply.cited)}\n  artifacts=${JSON.stringify(reply.artifacts.map(({ data, ...rest }) => ({ ...rest, view: data?.view, rows: data?.rows?.length, tables: Object.keys(data?.tables ?? {}) })))}\n  answer=${JSON.stringify(reply.answer)}`);
    return reply;
  };
  try {
    await expect.poll(finished, { timeout: 300000, intervals: [1000], message: `the agent never answered: ${question}` }).toBe(true);
  } catch (error) {
    report();
    throw error;
  } finally {
    collect();
    sink.replies = null;
  }
  return report();
}

async function ask(page, question) {
  const reply = await askOnce(page, question);
  if (reply.errors.length) throw new Error(`the model failed on "${question}": ${reply.errors.join("; ")}`);
  return reply;
}

test.describe.serial("the agent answers from the rows of each card", () => {
  test.skip(!AGENT_URL, "set E2E_AGENT_URL to the agent of the stack under test, which needs a model");
  setup(ROWS_CARDS, { workspaceTools: true });

  const answerOf = async (path) => (await fetch(new URL(path, BASE))).json();

  test("the agent reads each card's rows and answers with their numbers", async () => {
    test.setTimeout(1700000);
    const { page } = stack;
    await page.setViewportSize({ width: 1600, height: 4400 });
    await ready(page, ROWS_CARDS.trades);
    await openAgent(page, { fresh: true });

    const { tables } = await answerOf("/perspective/trades");
    const sectorOf = Object.fromEntries(tables.securities.rows.map((row) => [row.symbol, row.sector]));
    const technology = tables.trades.rows.filter((row) => sectorOf[row.symbol] === "Technology").reduce((sum, row) => sum + row.notional, 0);
    const sector = await ask(page, `Using the "${ROWS_CARDS.trades}" widget, what is the total notional of the trades in the Technology sector? Give the exact number.`);
    expect(sector.errors).toEqual([]);
    expect(near(sector.answer, technology, 0.005), `expected about ${technology}: ${sector.answer}`).toBe(true);

    const server = await ask(page, `In the "${ROWS_CARDS.server}" widget, on which date (YYYY-MM-DD) was the newest trade made?`);
    expect(server.errors).toEqual([]);
    expect(server.answer, "the date arrives as a date, not a number").toContain(new Date().toISOString().slice(0, 10));

    const orders = await ask(page, `How many orders in the "${ROWS_CARDS.orders}" widget have the symbol AAPL? Count the rows and give the exact number.`);
    const aapl = (await answerOf("/perspective/orders")).tables.orders.rows.filter((row) => row.symbol === "AAPL").length;
    expect(orders.errors).toEqual([]);
    expect(near(orders.answer, aapl, 0.1), `expected about ${aapl} (the book moves): ${orders.answer}`).toBe(true);

    await ready(page, ROWS_CARDS.ticks);
    const grouped = await ask(page, `Change the view of the "${ROWS_CARDS.ticks}" widget so that it groups the ticks by symbol and shows the total size of each symbol, then read the widget's rows and tell me the total size of NVDA.`);
    expect(grouped.errors).toEqual([]);
    const shown = await inFrame(page, ROWS_CARDS.ticks, async () => {
      const view = await document.querySelector("perspective-viewer").getView();
      const rows = await view.to_json();
      return rows.find((row) => JSON.stringify(row.__ROW_PATH__) === '["NVDA"]')?.size ?? null;
    });
    expect(shown, "the card is grouped by symbol and sums size").toBeGreaterThan(0);
    expect(near(grouped.answer, shown, 0), `expected ${shown}: ${grouped.answer}`).toBe(true);
  });
});

const SURFACE_CARDS = { ...ROWS_CARDS, selected: "Trades of the selection" };

const panelOf = async (page, name) => (await workspaceOf(page, name))?.panels?.main ?? null;

const viewRows = (page, name) =>
  inFrame(page, name, async () => {
    const viewer = document.querySelector("perspective-viewer");
    const view = await viewer.getView();
    return view.num_rows();
  }).catch(() => null);

const chatArtifacts = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('iframe[title$="(Perspective)"]')].filter((frame) => !frame.closest(".react-grid-item")).map((frame) => frame.title),
  );

async function artifactPanel(page) {
  const handles = await page.locator('iframe[title$="(Perspective)"]').elementHandles();
  for (const handle of handles.reverse()) {
    if (await handle.evaluate((frame) => Boolean(frame.closest(".react-grid-item")))) continue;
    const frame = await handle.contentFrame();
    if (!frame) return { error: "the artifact has no frame" };
    return frame.evaluate(async () => {
      const viewer = document.querySelector("perspective-viewer");
      if (!viewer) return { error: "no viewer in the artifact" };
      const saved = await viewer.saveWorkspace().catch((error) => ({ error: String(error) }));
      return saved?.error ? saved : (Object.values(saved?.panels ?? {})[0] ?? { error: "no panel" });
    });
  }
  return { error: "no artifact frame" };
}

async function openAgent(page, { fresh = false, reloaded = false } = {}) {
  const box = page.getByPlaceholder("Ask a question", { exact: false });
  if (!(await box.isVisible().catch(() => false))) await page.keyboard.press("ControlOrMeta+KeyL");
  await expect(box).toBeEnabled({ timeout: 30000 });
  if (!fresh) return;
  const header = page.locator("div").filter({ has: page.getByRole("button", { name: "Close Agent" }) }).filter({ has: page.locator("button[role='combobox']") }).last();
  const create = header.locator("button:has(use[href*='#plus'])").first();
  await expect(create).toBeEnabled({ timeout: 180000 });
  const clicked = await create.click({ timeout: 30000 }).then(() => true, () => false);
  if (!clicked) {
    if (reloaded) throw new Error("the new chat button never took a click, even after a reload");
    console.log("AGENT the new chat button took no click; reloading the page");
    await page.reload();
    return openAgent(page, { fresh: true, reloaded: true });
  }
  await expect(box).toBeEnabled({ timeout: 30000 });
}

test.describe("the agent changes the cards, makes artifacts and adds widgets", () => {
  test.skip(!AGENT_URL, "set E2E_AGENT_URL to the agent of the stack under test, which needs a model");
  setup(SURFACE_CARDS, { workspaceTools: true });

  test.beforeEach(async () => {
    test.setTimeout(1750000);
    await stack.page.setViewportSize({ width: 1600, height: 5200 });
  });

  test("the agent turns the trades card into a bar chart, and the view stays after a reload", async () => {
    const { page } = stack;
    await ready(page, SURFACE_CARDS.trades);
    await openAgent(page, { fresh: true });
    const reply = await ask(page, `Change the "${SURFACE_CARDS.trades}" widget into a Y Bar chart of total notional by desk, split by side.`);
    expect(reply.errors).toEqual([]);
    const wanted = (panel) => panel?.plugin === "Y Bar" && JSON.stringify(panel.group_by) === '["desk"]' && JSON.stringify(panel.split_by) === '["side"]' && (panel.columns ?? []).includes("notional");
    await expect.poll(async () => wanted(await panelOf(page, SURFACE_CARDS.trades)), { timeout: 60000, intervals: [1000], message: JSON.stringify(await panelOf(page, SURFACE_CARDS.trades)) }).toBe(true);
    await expect.poll(async () => coloredPixels(page, await page.locator(`.react-grid-item ${frameSelector(SURFACE_CARDS.trades)}`).screenshot()), { timeout: 30000, intervals: [700] }).toBeGreaterThan(5000);
    await page.waitForTimeout(20000);
    await page.reload();
    await ready(page, SURFACE_CARDS.trades);
    await expect.poll(async () => wanted(await panelOf(page, SURFACE_CARDS.trades)), { timeout: 60000, intervals: [1000] }).toBe(true);
    await page.screenshot({ path: ".results/agent-trades-chart.png" });
  });

  test("the agent puts each column of an X/Y Scatter in its slot", async () => {
    const { page } = stack;
    await ready(page, SURFACE_CARDS.trades);
    await openAgent(page);
    const reply = await ask(page, `Change the "${SURFACE_CARDS.trades}" widget into an X/Y Scatter chart with price on the X axis, quantity on the Y axis, the size of each point by notional, and the desk in the tooltip.`);
    expect(reply.errors).toEqual([]);
    const wanted = (panel) => {
      const columns = panel?.columns ?? [];
      return panel?.plugin === "X/Y Scatter" && columns[0] === "price" && columns[1] === "quantity" && columns[3] === "notional" && columns.indexOf("desk") >= 5;
    };
    try {
      await expect.poll(async () => wanted(await panelOf(page, SURFACE_CARDS.trades)), { timeout: 60000, intervals: [1000] }).toBe(true);
    } catch (error) {
      console.log(`SCATTER PANEL ${JSON.stringify(await panelOf(page, SURFACE_CARDS.trades))} TOASTS ${JSON.stringify(await page.locator("[data-sonner-toast]").allInnerTexts().catch(() => []))}`);
      throw error;
    }
    await expect.poll(async () => coloredPixels(page, await page.locator(`.react-grid-item ${frameSelector(SURFACE_CARDS.trades)}`).screenshot()), { timeout: 30000, intervals: [700] }).toBeGreaterThan(3000);
    await page.screenshot({ path: ".results/agent-trades-scatter.png" });
  });

  test("the agent groups the DuckDB tick history on the server", async () => {
    const { page } = stack;
    await ready(page, SURFACE_CARDS.ticks);
    await openAgent(page);
    const reply = await ask(page, `Change the view of the "${SURFACE_CARDS.ticks}" widget so that it groups the ticks by symbol and shows the average price and the total size of each symbol.`);
    expect(reply.errors).toEqual([]);
    try {
      await expect
        .poll(async () => {
          const panel = await panelOf(page, SURFACE_CARDS.ticks);
          return panel?.group_by?.[0] === "symbol" && ["avg", "mean"].includes(panel.aggregates?.price) && (panel.columns ?? []).includes("price") && (panel.columns ?? []).includes("size");
        }, { timeout: 60000, intervals: [1000] })
        .toBe(true);
    } catch (error) {
      console.log(`TICKS PANEL ${JSON.stringify(await panelOf(page, SURFACE_CARDS.ticks))} TOASTS ${JSON.stringify(await page.locator("[data-sonner-toast]").allInnerTexts().catch(() => []))}`);
      throw error;
    }
    const rows = await viewRows(page, SURFACE_CARDS.ticks);
    expect(rows, "ten symbols and the total, grouped by DuckDB").toBeLessThanOrEqual(12);
    expect(rows).toBeGreaterThanOrEqual(10);
    await page.screenshot({ path: ".results/agent-ticks-grouped.png" });
  });

  test("the agent sorts and narrows the Perspective server card", async () => {
    const { page } = stack;
    await ready(page, SURFACE_CARDS.server);
    await openAgent(page);
    const reply = await ask(page, `Change the view of the "${SURFACE_CARDS.server}" widget so that it shows only the columns symbol, desk and notional, sorted by notional from largest to smallest.`);
    expect(reply.errors).toEqual([]);
    await expect
      .poll(async () => {
        const panel = await panelOf(page, SURFACE_CARDS.server);
        return JSON.stringify([...(panel?.columns ?? [])].sort()) === '["desk","notional","symbol"]' && JSON.stringify(panel?.sort?.[0]) === '["notional","desc"]';
      }, { timeout: 60000, intervals: [1000], message: JSON.stringify(await panelOf(page, SURFACE_CARDS.server)) })
      .toBe(true);
  });

  test("the agent filters the live order flow", async () => {
    const { page } = stack;
    await ready(page, SURFACE_CARDS.orders);
    await openAgent(page);
    const reply = await ask(page, `Change the view of the "${SURFACE_CARDS.orders}" widget so that it shows only the orders whose status is Filled.`);
    expect(reply.errors).toEqual([]);
    await expect
      .poll(async () => {
        const panel = await panelOf(page, SURFACE_CARDS.orders);
        const filtered = (panel?.filter ?? []).some(([column, op, value]) => column === "status" && ((op === "==" && value === "Filled") || (op === "in" && JSON.stringify(value) === '["Filled"]')));
        return filtered && (panel?.columns ?? []).some((column) => column === "status");
      }, { timeout: 60000, intervals: [1000], message: JSON.stringify(await panelOf(page, SURFACE_CARDS.orders)) })
      .toBe(true);
  });

  test("the agent narrows the trades of the selection to one desk", async () => {
    const { page } = stack;
    await ready(page, SURFACE_CARDS.selected);
    await openAgent(page);
    const reply = await ask(page, `Make the "${SURFACE_CARDS.selected}" widget show only the trades of the Delta One desk.`);
    expect(reply.errors).toEqual([]);
    await expect
      .poll(async () =>
        inFrame(page, SURFACE_CARDS.selected, async () => {
          const viewer = document.querySelector("perspective-viewer");
          const view = await viewer.getView();
          const desks = (await view.to_columns()).desk ?? [];
          return desks.length > 0 && desks.every((desk) => desk === "Delta One" || desk === null);
        }).catch(() => false), { timeout: 90000, intervals: [1500] })
      .toBe(true);
  });

  test("the agent shows a Perspective artifact from the loaded rows, and it becomes a card", async () => {
    const { page } = stack;
    await openAgent(page);
    const before = await chatArtifacts(page);
    const reply = await ask(page, `Load the rows of the "${SURFACE_CARDS.trades}" widget and show them as a Perspective Treemap of notional grouped by sector, then symbol.`);
    expect(reply.errors).toEqual([]);
    const treemap = (panel) => panel?.plugin === "Treemap" && JSON.stringify(panel.group_by) === '["sector","symbol"]' && (panel.columns ?? []).some((column) => /notional/.test(column ?? ""));
    await expect.poll(async () => (await chatArtifacts(page)).length, { timeout: 60000, intervals: [1000] }).toBeGreaterThan(before.length);
    let last = null;
    try {
      await expect.poll(async () => treemap((last = await artifactPanel(page).catch((error) => ({ error: String(error) })))), { timeout: 60000, intervals: [1000] }).toBe(true);
    } catch (error) {
      console.log(`ARTIFACT PANEL ${JSON.stringify(last)}`);
      await page.screenshot({ path: ".results/agent-artifact-failed.png" });
      throw error;
    }
    await page.screenshot({ path: ".results/agent-artifact.png" });
    const title = (await chatArtifacts(page)).at(-1).replace(/ \(Perspective\)$/, "");
    const cards = await page.locator(".react-grid-item").count();
    await page.getByTestId("create-widget-from-plugin-artifact-button").last().click();
    await expect.poll(() => page.locator(".react-grid-item").count(), { timeout: 30000 }).toBe(cards + 1);
    await closeAgent(page);
    try {
      await expect.poll(async () => treemap(await panelOf(page, title)), { timeout: 90000, intervals: [1000] }).toBe(true);
    } catch (error) {
      const titles = await page.locator(".react-grid-item iframe").evaluateAll((frames) => frames.map((frame) => frame.title));
      console.log(`ARTIFACT CARD title=${JSON.stringify(title)} cards=${JSON.stringify(titles)} panel=${JSON.stringify(await panelOf(page, title))}`);
      await page.screenshot({ path: ".results/agent-artifact-card-failed.png" });
      throw error;
    }
  });

  test("the agent adds a catalog card to the dashboard", async () => {
    const { page } = stack;
    await openAgent(page);
    const cards = await page.locator(".react-grid-item").count();
    const reply = await ask(page, `Add the "${CARDS.desks}" widget from the E2E Perspective backend to this dashboard.`);
    expect(reply.errors).toEqual([]);
    await expect.poll(() => page.locator(".react-grid-item").count(), { timeout: 60000 }).toBe(cards + 1);
    await expect.poll(async () => (await panelOf(page, CARDS.desks))?.plugin ?? null, { timeout: 90000, intervals: [1000] }).toBe("Y Bar");
    await page.screenshot({ path: ".results/agent-surfaces.png" });
  });
});

test.describe.serial("the MCP companion works the cards through the bridge", () => {
  setup({ trades: CARDS.trades, ticks: TICKS.DuckDB });

  test("list, schema, create, read, update, data and delete through /mcp", async () => {
    test.setTimeout(600000);
    const { page } = stack;
    await page.setViewportSize({ width: 1600, height: 4400 });
    await ready(page, CARDS.trades);
    await ready(page, TICKS.DuckDB);
    const ok = (result, label) => {
      const value = resultOf(result);
      expect(value?.ok, `${label}: ${result.text.slice(0, 500)}`).toBe(true);
      return value.data;
    };
    const { call, close } = await companion(page, "E2E Perspective surfaces");
    try {
      const listed = ok(await call("list_available_widgets", { origin: BACKEND_NAME }), "list_available_widgets");
      const ids = JSON.stringify(listed);
      for (const id of ["perspective_trades", "perspective_orders", "perspective_server", "perspective_ticks"]) expect(ids, id).toContain(id);
      const schema = ok(await call("get_widget_schema", { origin: BACKEND_NAME, widget_id: "perspective_desks" }), "get_widget_schema");
      expect(JSON.stringify(schema), "the schema offers the view setting").toContain("view");
      const cards = await page.locator(".react-grid-item").count();
      const view = { plugin: "X Bar", group_by: ["desk"], columns: ["quantity"], title: "Quantity by desk" };
      const added = ok(await call("create_widget", { origin: BACKEND_NAME, widget_id: "perspective_desks", ui_args: { config: { view: JSON.stringify(view) } } }), "create_widget");
      await expect.poll(() => page.locator(".react-grid-item").count(), { timeout: 30000 }).toBe(cards + 1);
      await expect.poll(async () => (await panelOf(page, CARDS.desks))?.plugin ?? null, { timeout: 90000, intervals: [1000] }).toBe("X Bar");
      const uuid = JSON.stringify(added).match(/"widget_uuid":"([0-9a-f-]{36})"/)?.[1];
      expect(uuid, JSON.stringify(added).slice(0, 400)).toBeTruthy();
      const read = ok(await call("read_widget", { widget_uuid: uuid }), "read_widget");
      expect(JSON.stringify(read), "read_widget returns the view").toContain("X Bar");
      const next = { plugin: "Treemap", group_by: ["desk", "side"], columns: { Size: "notional" } };
      ok(await call("update_widget", { widget_uuid: uuid, ui_args: { config: { view: JSON.stringify(next) } } }), "update_widget");
      await expect.poll(async () => JSON.stringify((await panelOf(page, CARDS.desks))?.group_by ?? null), { timeout: 60000, intervals: [1000] }).toBe('["desk","side"]');
      expect((await panelOf(page, CARDS.desks)).plugin).toBe("Treemap");
      const grouped = await call("get_widget_data", { origin: BACKEND_NAME, widget_id: "perspective_desks", widget_uuid: uuid, data_args: {} });
      expect(contentOf(grouped)?.length, "the new card's rows").toBe(TRADE_COUNT);
      const slots = { "X Axis": "price", "Y Axis": "quantity", Size: "notional", Tooltip: ["desk", "side"] };
      ok(await call("update_widget", { widget_uuid: uuid, ui_args: { config: { view: JSON.stringify({ plugin: "X/Y Scatter", columns: slots }) } } }), "update_widget scatter");
      await expect
        .poll(async () => JSON.stringify((await panelOf(page, CARDS.desks))?.columns ?? null), { timeout: 60000, intervals: [1000] })
        .toBe(JSON.stringify(["price", "quantity", null, "notional", null, "desk", "side"]));
      await inFrame(page, CARDS.desks, async () => {
        await new Promise((resolve) => setTimeout(resolve, 900));
        await document.querySelector("perspective-viewer").restore({ sort: [["price", "desc"]] });
      });
      let text = "";
      await expect
        .poll(async () => {
          text = ok(await call("read_widget", { widget_uuid: uuid }), "read_widget saved")?.widget?.ui_args?.config?.view ?? "";
          return text.includes('"price","desc"');
        }, { timeout: 60000, intervals: [2000] })
        .toBe(true);
      expect(text, "the saved view holds no null").not.toMatch(/[:,[]\s*null\b/);
      const savedPanel = Object.values(JSON.parse(text).panels)[0];
      expect(savedPanel.plugin).toBe("X/Y Scatter");
      expect(savedPanel.columns, "the card saves its columns by slot name").toEqual(slots);
      ok(await call("update_widget", { widget_uuid: uuid, ui_args: { config: { view: JSON.stringify({ plugin: "Treemap", group_by: ["desk"], columns: ["notional"] }) } } }), "update_widget positional");
      await expect
        .poll(async () => (await page.locator("[data-sonner-toast]").allInnerTexts().catch(() => [])).join(" | "), { timeout: 60000, intervals: [1000] })
        .toContain("columns of Treemap is an object by slot (Size, Color, Tooltip)");
      expect((await panelOf(page, CARDS.desks)).plugin, "the refused view is not drawn").not.toBe("Treemap");
      const uuids = await uuidsOnDashboard(call);
      ok(await call("update_widget", { widget_uuid: uuids[TICKS.DuckDB], ui_args: { config: { view: JSON.stringify({ group_by: ["symbol"], columns: ["size", "price"], aggregates: { size: "sum", price: "avg" } }) } } }), "update_widget ticks");
      await expect.poll(async () => JSON.stringify((await panelOf(page, TICKS.DuckDB))?.group_by ?? null), { timeout: 60000, intervals: [1000] }).toBe('["symbol"]');
      const ticks = contentOf(await call("get_widget_data", { origin: BACKEND_NAME, widget_id: "perspective_ticks", widget_uuid: uuids[TICKS.DuckDB], data_args: {} }));
      expect(ticks?.map((row) => row.symbol).sort(), "one row for each symbol, grouped by DuckDB").toHaveLength(10);
      expect(ticks.reduce((sum, row) => sum + row.size, 0)).toBeGreaterThan(100000000);
      const saved = {
        version: "5.10.0",
        layout: { type: "tab-layout", tabs: ["main"], selected: 0 },
        panels: {
          main: {
            version: "5.10.0",
            columns_config: {},
            plugin: "Datagrid",
            plugin_config: {},
            table: "data.ticks",
            theme: "Pro",
            title: "Tick history grouped by symbol",
            group_by: ["symbol"],
            split_by: [],
            sort: [],
            filter: [],
            group_rollup_mode: "rollup",
            split_rollup_mode: "flat",
            expressions: {},
            columns: ["symbol", "price", "size"],
            aggregates: { price: "mean", size: "sum" },
          },
        },
      };
      ok(await call("update_widget", { widget_uuid: uuids[TICKS.DuckDB], ui_args: { config: { view: JSON.stringify(saved) } } }), "update_widget saved view");
      await page.waitForTimeout(8000);
      const toasts = await page.locator("[data-sonner-toast]").allInnerTexts().catch(() => []);
      console.log(`TICKS ${JSON.stringify(await panelOf(page, TICKS.DuckDB))} TOASTS ${JSON.stringify(toasts)}`);
      await expect.poll(async () => JSON.stringify((await panelOf(page, TICKS.DuckDB))?.group_by ?? null), { timeout: 30000, intervals: [1000] }).toBe('["symbol"]');
      expect(await viewRows(page, TICKS.DuckDB), "one row for each symbol and the total").toBeLessThanOrEqual(11);
      ok(await call("delete_widget", { widget_uuid: uuid }), "delete_widget");
      await expect.poll(() => page.locator(".react-grid-item").count(), { timeout: 30000 }).toBe(cards);
    } finally {
      await close();
    }
  });
});

test.describe.serial("a saved-workspace view written to a fresh DuckDB card after the agent read its rows", () => {
  setup({ ticks: TICKS.DuckDB });

  test("is applied on the server, grouped", async () => {
    const { page } = stack;
    await page.setViewportSize({ width: 1600, height: 3000 });
    await ready(page, TICKS.DuckDB);
    const { call, close } = await companion(page, "E2E Perspective fresh ticks");
    const messages = [];
    const watch = setInterval(async () => {
      for (const text of await page.locator("[data-sonner-toast], [role='status'], [role='alert']").allInnerTexts().catch(() => [])) if (text && !messages.includes(text)) messages.push(text);
    }, 200);
    try {
      const uuids = await uuidsOnDashboard(call);
      const view = {
        version: "5.10.0",
        layout: { type: "tab-layout", tabs: ["main"], selected: 0 },
        panels: {
          main: {
            version: "5.10.0",
            columns_config: {},
            plugin: "Datagrid",
            plugin_config: {},
            table: "data.ticks",
            theme: "Pro",
            title: "data.ticks",
            group_by: ["symbol"],
            split_by: [],
            sort: [],
            filter: [],
            group_rollup_mode: "rollup",
            split_rollup_mode: "flat",
            expressions: {},
            columns: ["symbol", "size"],
            aggregates: { size: "sum" },
          },
        },
      };
      const before = contentOf(await call("get_widget_data", { origin: BACKEND_NAME, widget_id: "perspective_ticks", widget_uuid: uuids[TICKS.DuckDB], data_args: {} }));
      expect(before?.length).toBeGreaterThan(0);
      const result = resultOf(await call("update_widget", { widget_uuid: uuids[TICKS.DuckDB], ui_args: { config: { view: JSON.stringify(view) } } }));
      expect(result?.ok).toBe(true);
      try {
        await expect.poll(async () => JSON.stringify((await panelOf(page, TICKS.DuckDB))?.group_by ?? null), { timeout: 45000, intervals: [1000] }).toBe('["symbol"]');
      } catch (error) {
        console.log(`FRESH PANEL ${JSON.stringify(await panelOf(page, TICKS.DuckDB))} MESSAGES ${JSON.stringify(messages)}`);
        throw error;
      }
      expect(await viewRows(page, TICKS.DuckDB)).toBeLessThanOrEqual(11);
    } finally {
      clearInterval(watch);
      await close();
    }
  });
});
