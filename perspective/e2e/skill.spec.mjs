import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { trades } from "./data.mjs";
import { errors, open, settled, violations, waitFor } from "./harness.mjs";

const skill = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/skills/perspective.md"), "utf8");
const blocks = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]));

const sectors = ["Technology", "Financials", "Energy", "Health Care"];
const rows = trades.slice(0, 200).map((row, i) => ({
  ...row,
  sector: sectors[i % sectors.length],
  pnl: Math.round((row.notional * (((i * 37) % 21) - 10)) / 1000) / 100,
  ask: row.price + 0.02,
  bid: row.price - 0.02,
}));

const whole = (block) => "rows" in block || "tables" in block;
const call = (block) => "widget_uuid" in block;
const calls = blocks.filter(call);
const views = [...blocks.filter((block) => !whole(block) && !call(block)), ...calls.map((block) => JSON.parse(block.ui_args.config.view))];
const artifacts = blocks.filter(whole);

test("the skill has examples of every kind", () => {
  expect(artifacts).toHaveLength(2);
  expect(calls).toHaveLength(1);
  expect(views.length).toBeGreaterThanOrEqual(6);
});

for (const [i, block] of artifacts.entries()) {
  test(`skill artifact ${i + 1} renders`, async ({ page }) => {
    await open(page, { widget: "table", values: { data: block } });
    expect(await violations(page)).toEqual([]);
    expect(await errors(page)).toEqual([]);
    expect(await page.evaluate(() => window.__calls.filter((call) => call.name === "core:ui:notify" && call.message.level === "error"))).toEqual([]);
  });
}

for (const [i, block] of views.entries()) {
  test(`skill view ${i + 1} is accepted`, async ({ page }) => {
    await open(page, { widget: "table", values: { data: { rows, schema: { notional: "float", pnl: "float", price: "float", ask: "float", bid: "float" } } } });
    await page.evaluate((view) => window.model.set("config", { view: JSON.stringify(view) }), block);
    await settled(page);
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => window.__calls.filter((call) => call.name === "core:ui:notify" && call.message.level === "error").map((call) => call.message.text))).toEqual([]);
    expect(await errors(page)).toEqual([]);
  });
}
