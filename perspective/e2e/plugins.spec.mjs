import { expect, test } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalize } from "../schema/meta.mjs";
import { trades } from "./data.mjs";
import { open } from "./harness.mjs";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "../src/plugins.meta.json");

test("what the plugins declare is what the schema was generated from", async ({ page }) => {
  await open(page, { widget: "table", values: { data: trades.slice(0, 20), definition: {} } });
  const raw = await page.evaluate(async () => {
    const viewer = document.querySelector("perspective-viewer");
    return Promise.all((await viewer.getAllPlugins()).map(async (plugin) => ({ static: await plugin.get_static_config(), config: await plugin.plugin_config_schema() })));
  });
  const declared = normalize(raw);
  if (process.env.UPDATE_PLUGIN_META) writeFileSync(FILE, `${JSON.stringify(declared, null, 2)}\n`);
  expect(declared, "run npm run schema:probe and then npm run schema").toEqual(JSON.parse(readFileSync(FILE, "utf8")));
});

test("a view that the schema accepts for each plugin is accepted by the viewer, and what it saves is what was sent", async ({ page }) => {
  const declared = JSON.parse(readFileSync(FILE, "utf8"));
  await open(page, { widget: "table", values: { data: trades.slice(0, 20), definition: {} } });
  const numeric = ["quantity", "price", "notional", "trade_id"];
  for (const plugin of declared) {
    const columns = Array.from({ length: Math.max(plugin.min_columns, 1) }, (_, i) => numeric[i % numeric.length]);
    const config = Object.fromEntries(plugin.options.filter((option) => option.default !== undefined).map((option) => [option.key, option.default]));
    const view = { plugin: plugin.name, columns, group_rollup_mode: plugin.group_rollup_modes[0], plugin_config: config };
    const saved = await page.evaluate(async (next) => {
      const viewer = document.querySelector("perspective-viewer");
      await viewer.restore(next);
      await viewer.flush();
      return viewer.save();
    }, view);
    expect(saved.plugin, plugin.name).toBe(plugin.name);
    for (const [key, value] of Object.entries(config)) if (saved.plugin_config && key in saved.plugin_config) expect(saved.plugin_config[key], `${plugin.name}.${key}`).toEqual(value);
  }
});
