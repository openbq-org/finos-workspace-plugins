import { expect, test } from "@playwright/test";
import { quote, quotes } from "./data.mjs";
import { errors, notices, open, schemaOf, sizeOf, violations, waitFor, workspaceOf } from "./harness.mjs";

const rowsOf = (page, table) =>
  page.evaluate(async (name) => {
    const viewer = document.querySelector("perspective-viewer");
    const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
    const view = await (await client.open_table(name)).view();
    try {
      return await view.to_json();
    } finally {
      await view.delete();
    }
  }, table);

const send = (page, messages) => page.evaluate((list) => window.model.message({ kind: "workspace-event", name: "stream", messages: list }), messages);

test("snapshot, upsert and remove by key", async ({ page }) => {
  await open(page, { widget: "streaming", values: { data: quotes(0), definition: { index: "symbol" } } });
  expect(await sizeOf(page, "data")).toBe(10);
  await page.evaluate(() => window.model.message({ kind: "workspace-event", name: "stream-status", state: "live" }));
  await expect(page.locator(".psp-status")).toHaveText("Live");
  await send(page, [{ op: "upsert", rows: [quote("AAPL", 5), quote("TSLA", 5, 352.6)] }]);
  await waitFor(
    page,
    async (expected) => {
      const viewer = document.querySelector("perspective-viewer");
      const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
      const view = await (await client.open_table("data")).view();
      const rows = await view.to_json();
      await view.delete();
      return rows.length === 11 && rows.find((row) => row.symbol === "AAPL").last === expected;
    },
    quote("AAPL", 5).last,
  );
  const rows = await rowsOf(page, "data");
  expect(rows.find((row) => row.symbol === "AAPL").last).toBe(quote("AAPL", 5).last);
  await send(page, [{ op: "remove", ids: ["TSLA"] }]);
  await waitFor(page, async () => {
    const viewer = document.querySelector("perspective-viewer");
    const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
    return (await (await client.open_table("data")).size()) === 10;
  });
  await send(page, [{ op: "snapshot", rows: [quote("MSFT", 1), quote("NVDA", 1)] }]);
  await waitFor(page, async () => {
    const viewer = document.querySelector("perspective-viewer");
    const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
    return (await (await client.open_table("data")).size()) === 2;
  });
  await page.evaluate(() => window.model.message({ kind: "workspace-event", name: "stream-status", state: "retrying", retryIn: 4 }));
  await expect(page.locator(".psp-status")).toHaveText("Disconnected, retrying in 4 s");
  expect(await violations(page)).toEqual([]);
  expect(await errors(page)).toEqual([]);
});

test("an append-only feed with a limit keeps the newest rows", async ({ page }) => {
  await open(page, { widget: "streaming", values: { data: [quote("AAPL", 0)], definition: { limit: 5 } } });
  await send(page, [{ op: "upsert", rows: Array.from({ length: 12 }, (_, i) => quote("MSFT", i + 1)) }]);
  await waitFor(page, async () => {
    const viewer = document.querySelector("perspective-viewer");
    const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
    const view = await (await client.open_table("data")).view();
    const rows = await view.to_json();
    await view.delete();
    return rows.length === 5 && rows.at(-1).volume === 13000;
  });
  const rows = await rowsOf(page, "data");
  expect(rows.map((row) => row.volume)).toEqual([9000, 10000, 11000, 12000, 13000]);
});

test("a stream with no first rows creates its tables from the first messages", async ({ page }) => {
  await page.addInitScript(() => {});
  await open(page, { widget: "streaming", values: { data: [], definition: { schema: { symbol: "string", last: "float" }, index: "symbol" } } });
  await send(page, [{ op: "snapshot", rows: [{ symbol: "AAPL", last: 227.5 }] }]);
  await waitFor(page, async () => {
    const viewer = document.querySelector("perspective-viewer");
    const client = await viewer.getClient({ panel: viewer.getPanelNames()[0] });
    return (await (await client.open_table("data")).size()) === 1;
  });
  expect(await schemaOf(page, "data")).toEqual({ symbol: "string", last: "float" });
  expect(await notices(page)).toEqual([]);
});
