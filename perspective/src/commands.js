export const COMMAND_SCOPES = ["context-menu", "chart-tooltip"];
const LINK = /^https?:\/\/\S+$/i;

export function commandsFor(hit, { canSelect }) {
  if (!hit) return [];
  const commands = [];
  if (hit.value !== undefined && hit.value !== null) commands.push({ kind: "Command", key: "copy-value", label: "Copy value" });
  if (hit.kind === "row" || hit.kind === "cell") commands.push({ kind: "Command", key: "copy-row", label: "Copy row as JSON" });
  if (typeof hit.value === "string" && LINK.test(hit.value)) commands.push({ kind: "Command", key: "open-link", label: "Open link" });
  if (canSelect()) commands.push({ kind: "Command", key: "select", label: "Use as dashboard filter" });
  return commands;
}

export function installCommands({ viewer, invoke, notify, signal, canSelect, select }) {
  const copy = async (text) => {
    try {
      await invoke("core:clipboard:write", { text });
      notify("success", "Copied to the clipboard.");
    } catch (error) {
      notify("error", error?.message ?? "The clipboard did not accept the text.");
    }
  };

  const rowOf = async (context) => {
    const table = await viewer.getTable({ panel: context.panel });
    const view = await table.view(context.hit.config);
    try {
      const [row] = await view.to_json({ end_row: 1 });
      return row ?? null;
    } finally {
      await view.delete();
    }
  };

  viewer.setCommandSchema?.((context) => ({ commands: commandsFor(context.hit, { canSelect }) }), { scopes: COMMAND_SCOPES })?.catch?.(() => {});

  viewer.addEventListener(
    "perspective-command",
    async (event) => {
      const { key, context } = event.detail ?? {};
      const hit = context?.hit;
      if (!hit) return;
      try {
        if (key === "copy-value") await copy(String(hit.value));
        else if (key === "copy-row") await copy(JSON.stringify(await rowOf(context), null, 2));
        else if (key === "open-link") await invoke("core:ui:open-link", { url: String(hit.value) });
        else if (key === "select") select(Array.isArray(hit.config?.filter) ? hit.config.filter : []);
      } catch (error) {
        notify("error", error?.message ?? "The command failed.");
      }
    },
    { signal },
  );
}
