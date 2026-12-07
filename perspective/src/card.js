import { runAction } from "./actions.js";
import { installCommands } from "./commands.js";
import { migrate, validate } from "./engine.js";
import { columnProblems, completeToken, definitionToken, fit, fromEngine, PANEL_KEYS, parseView, plainFilter, prune, sanitize, shownTable, toEngine, toWorkspace, unknownViewKeys, VIEW_KEYS, normalizePlugin } from "./view.js";

export const SAVE_DELAY_MS = 500;
export const QUIET_MS = 700;
export const SELECTION_PARAM = "selection";
const SAVE_EVENTS = ["perspective-config-update", "perspective-layout-update", "perspective-global-filter-update", "perspective-column-style-change"];
const QUERY_KEYS = ["columns", "group_by", "split_by", "sort", "filter", "filter_op", "expressions", "aggregates", "windows", "group_rollup_mode", "split_rollup_mode"];

export const themeVariables = (theme) => {
  const tokens = theme?.tokens && typeof theme.tokens === "object" ? theme.tokens : {};
  const pick = (...names) => names.map((name) => tokens[name]).find(Boolean);
  const variables = {
    "--psp--background-color": pick("card", "background"),
    "--psp--color": pick("card-foreground", "foreground"),
    "--psp-active--color": pick("brand-main"),
    "--psp-datagrid--border-color": pick("border"),
    "--psp-inactive--border-color": pick("border"),
  };
  return { variables: Object.fromEntries(Object.entries(variables).filter(([, value]) => value)), fontFamily: tokens["font-family"] };
};

export function explainVerdict(verdict) {
  if (!verdict || typeof verdict !== "object") return null;
  if ("config_error" in verdict) return String(verdict.config_error);
  if ("expression_errors" in verdict) {
    return Object.entries(verdict.expression_errors)
      .map(([name, error]) => `${name}: ${error.error_message}`)
      .join("; ");
  }
  return null;
}

let current = null;
export const currentCard = () => current;

export async function createCard({ model, el, signal, experimental, makeSource, hasStatus = false, rows = false }) {
  const invoke = (name, msg, options) => experimental.invoke(name, msg, options);
  const notify = (level, text) => invoke("core:ui:notify", { level, text }).catch(() => {});

  const root = document.createElement("div");
  root.className = "psp-root";
  const status = document.createElement("div");
  status.className = "psp-status";
  status.setAttribute("aria-live", "polite");
  status.hidden = !hasStatus;
  const host = document.createElement("div");
  host.className = "psp-host";
  const message = document.createElement("p");
  message.className = "psp-message";
  message.hidden = true;
  const viewer = document.createElement("perspective-viewer");
  host.append(viewer, message);
  root.append(status, host);
  el.replaceChildren(root);

  let extra = {};
  const config = () => model.get("config") ?? {};
  const definition = () => ({ ...(model.get("definition") ?? {}), ...extra });
  const params = () => model.get("params") ?? {};

  let loaded = false;
  let lastWritten = typeof config().view === "string" ? config().view : "";
  let quietUntil = 0;
  let saveTimer;
  let lastError = null;
  let selection = "";
  const stopped = () => signal.aborted;

  const say = (text, live = false) => {
    status.textContent = text;
    status.dataset.live = String(live);
  };
  const show = (text) => {
    message.textContent = text ?? "";
    message.hidden = !text;
  };

  const applyTheme = () => {
    const { variables, fontFamily } = themeVariables(model.get("theme"));
    for (const [name, value] of Object.entries(variables)) viewer.style.setProperty(name, value);
    if (fontFamily) viewer.style.fontFamily = fontFamily;
    viewer.restyleElement?.().catch?.(() => {});
  };

  const quiet = () => {
    quietUntil = performance.now() + QUIET_MS;
  };

  const initialToken = () => toEngine(definitionToken(definition(), source.hosted()));

  const currentTable = async () => shownTable(await viewer.saveWorkspace().catch(() => null), definition(), source.hosted());

  const restore = async (token) => {
    quiet();
    await viewer.restoreWorkspace(token);
    quiet();
  };

  const explain = async (token) => {
    for (const panel of Object.values(token.panels ?? {})) {
      const table = typeof panel.table === "string" ? await source.tableOf(panel.table).catch(() => null) : null;
      if (!table?.describe) continue;
      const part = Object.fromEntries(QUERY_KEYS.filter((key) => panel[key] !== undefined).map((key) => [key, panel[key]]));
      const problem = explainVerdict(await table.describe(part).catch((error) => ({ config_error: error?.message ?? String(error) })));
      if (problem) return problem;
    }
    return null;
  };

  const fail = (text) => {
    lastError = text;
    notify("error", text);
  };

  const applyInitial = async () => {
    const token = initialToken();
    if (!token) return;
    try {
      await restore(completeToken(token, source.schemas()));
    } catch (error) {
      fail(`The starting view could not be applied: ${error?.message ?? error}`);
      await restore(completeToken({ panels: { main: { table: source.hosted()[0] } } }, source.schemas())).catch(() => {});
    }
  };

  const upgraded = async (token) => {
    if (typeof token.version !== "string") return token;
    return (await migrate("workspace", token)).value;
  };

  const applyView = async (given) => {
    let token = given;
    try {
      token = await upgraded(token);
    } catch (error) {
      fail(`The saved view could not be upgraded: ${error?.message ?? error}`);
      return applyInitial();
    }
    const pruned = prune(token, source.hosted());
    token = pruned.token;
    if (pruned.dropped.length) notify("warning", `Panels without their table were left out: ${pruned.dropped.join(", ")}.`);
    if (!Object.keys(token.panels ?? {}).length) return applyInitial();
    const cleaned = sanitize(token, source.schemas());
    token = cleaned.token;
    if (cleaned.dropped.length) notify("warning", `Columns that no longer exist were left out of the view: ${cleaned.dropped.join(", ")}.`);
    try {
      await validate("workspace", token);
      const problem = await explain(token);
      if (problem) throw new Error(problem);
      await restore(token);
      lastError = null;
    } catch (error) {
      fail(`The view could not be applied: ${error?.message ?? error}`);
      await applyInitial();
    }
  };

  let names = null;
  const pluginNames = async () => {
    if (!names) names = await Promise.all((await viewer.getAllPlugins()).map(async (plugin) => (await plugin.get_static_config()).name)).catch(() => []);
    return names;
  };

  const adopt = async (text) => {
    if (rows || !text.trim()) return applyInitial();
    const parsed = normalizePlugin(parseView(text), await pluginNames());
    if (!parsed) {
      let reason = "it does not hold an object";
      try {
        JSON.parse(text);
      } catch (error) {
        reason = error?.message ?? String(error);
      }
      fail(`The view setting is not a JSON object: ${reason}.`);
      return applyInitial();
    }
    const saved = await viewer.save().catch(() => ({}));
    const wrong = unknownViewKeys(parsed, [...PANEL_KEYS, ...Object.keys(saved ?? {})]);
    if (wrong.length) {
      fail(`The view was not applied, because the viewer has no ${wrong.join(", ")}. A panel takes ${VIEW_KEYS.join(", ")}, table and title, and settings is true or false.`);
      return applyInitial();
    }
    const shape = columnProblems(parsed);
    if (shape.length) {
      fail(`The view was not applied, because ${shape.join("; ")}.`);
      return applyInitial();
    }
    return applyView(toEngine(toWorkspace(parsed, await currentTable())));
  };

  const save = async () => {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (rows || stopped() || !loaded) return;
    let token;
    try {
      token = fromEngine(await viewer.saveWorkspace());
    } catch {
      return;
    }
    const result = fit(config(), token);
    if (!result) {
      notify("warning", "The view is too large to save.");
      return;
    }
    if (result.dropped.length) notify("warning", `The saved view leaves out ${result.dropped.join(", ")}, because it is large.`);
    if (result.view === lastWritten) return;
    lastWritten = result.view;
    model.set("config", { ...config(), view: result.view });
    model.save_changes();
  };

  const changed = () => {
    if (!loaded || performance.now() < quietUntil) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_DELAY_MS);
  };

  const onConfig = () => {
    const text = typeof config().view === "string" ? config().view : "";
    if (text === lastWritten) return;
    lastWritten = text;
    if (loaded) adopt(text);
  };

  const hasSelectionParam = () => Object.hasOwn(params(), SELECTION_PARAM);
  const writeSelection = (filters) => {
    if (!hasSelectionParam()) return false;
    const text = JSON.stringify({ filters: filters.map(plainFilter) });
    if (text === selection) return true;
    selection = text;
    model.set("params", { ...params(), [SELECTION_PARAM]: text });
    model.save_changes();
    return true;
  };

  const sized = () => el.clientWidth > 0 && el.clientHeight > 0;
  const whenSized = () =>
    sized()
      ? Promise.resolve()
      : new Promise((resolve) => {
          const observer = new ResizeObserver(() => {
            if (sized()) {
              observer.disconnect();
              resolve();
            }
          });
          observer.observe(el);
          signal.addEventListener("abort", () => {
            observer.disconnect();
            resolve();
          });
        });

  say("Loading Perspective…");
  const source = await makeSource({ invoke, model, notify });
  const client = await source.open(invoke);
  await source.attach?.(client);
  await viewer.load(client);
  applyTheme();
  say(hasStatus ? "Connecting…" : "");

  for (const name of SAVE_EVENTS) viewer.addEventListener(name, changed, { signal });
  viewer.addEventListener(
    "perspective-select",
    (event) => {
      const detail = event.detail;
      if (!detail) return;
      writeSelection(detail.selected ? (detail.insertFilters ?? []) : []);
    },
    { signal },
  );
  installCommands({ viewer, invoke, notify, signal, source, canSelect: hasSelectionParam, select: writeSelection });

  let resizing = 0;
  const resizer = new ResizeObserver(() => {
    cancelAnimationFrame(resizing);
    resizing = requestAnimationFrame(() => {
      if (sized() && !stopped()) viewer.resize?.().catch?.(() => {});
    });
  });
  resizer.observe(el);
  const onEvent = (event) => {
    if (event?.kind === "workspace-event" && event.name === "action") runAction(card, event.id).catch((error) => notify("error", error?.message ?? String(error)));
  };
  model.on("change:theme", applyTheme);
  model.on("change:config", onConfig);
  model.on("msg:custom", onEvent);

  const card = {
    viewer,
    client,
    invoke,
    notify,
    say,
    show,
    model,
    definition,
    config,
    source,
    lastError: () => lastError,
    setView(view) {
      extra = view && typeof view === "object" ? view : {};
    },
    async reset() {
      lastWritten = "";
      model.set("config", { ...config(), view: "" });
      model.save_changes();
      await applyInitial();
    },
    isLoaded: () => loaded,
    save,
    async begin() {
      await whenSized();
      if (stopped()) return;
      loaded = true;
      await adopt(lastWritten);
    },
    async reapply() {
      if (stopped()) return;
      if (!loaded) return card.begin();
      await adopt(lastWritten);
    },
    async refresh(parsed) {
      if (stopped()) return;
      let held = null;
      const plan = await source.tables.apply(parsed, {
        release: async () => {
          held = await viewer.saveWorkspace().catch(() => null);
          await viewer.restoreWorkspace({ panels: {}, derived_tables: {} }).catch(() => {});
        },
      });
      source.setSchemas(parsed.schemas);
      show("");
      if (!loaded) return card.begin();
      if (plan.structural) await applyView(held ?? toEngine(toWorkspace(parseView(lastWritten) ?? {}, await currentTable())) ?? initialToken());
    },
    viewConfigKeys: VIEW_KEYS,
  };

  signal.addEventListener("abort", async () => {
    clearTimeout(saveTimer);
    cancelAnimationFrame(resizing);
    resizer.disconnect();
    model.off("change:theme", applyTheme);
    model.off("change:config", onConfig);
    model.off("msg:custom", onEvent);
    if (current === card) current = null;
    await viewer.delete?.().catch(() => {});
    await source.dispose?.().catch(() => {});
    try {
      await client.terminate?.();
    } catch {}
  });

  current = card;
  return card;
}
