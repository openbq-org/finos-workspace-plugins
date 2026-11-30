import { gridStateOf } from "./grid.js";
import { queryEndpoint } from "./requests.js";

export const GRID_EVENTS = [
  "cellClicked",
  "cellDoubleClicked",
  "cellValueChanged",
  "selectionChanged",
  "filterChanged",
  "sortChanged",
  "columnRowGroupChanged",
  "columnPivotChanged",
  "columnValueChanged",
  "columnPivotModeChanged",
  "rowGroupOpened",
];

const cell = (event) => ({ rowId: event.node?.id, colId: event.column?.getColId() });
const click = (event) => ({
  ...cell(event),
  value: event.value instanceof Date ? event.value.toISOString() : event.value,
});
const detailOf = {
  cellClicked: click,
  cellDoubleClicked: click,
  cellValueChanged: (event) => ({ ...cell(event), oldValue: event.oldValue, newValue: event.newValue }),
  rowGroupOpened: (event) => ({ rowId: event.node?.id, key: event.node?.key, expanded: event.expanded }),
};

const NO_BODY = /the widget has no endpoint|its method is not POST/;

export function attachGridEvents(api, configured, { experimental, shouldSend = () => true, onAnswer } = {}) {
  const events = GRID_EVENTS.filter((name) => Array.isArray(configured) && configured.includes(name));
  let attached = true;
  let applying = false;
  const live = () => attached && !api.isDestroyed();
  const detach = () => {
    attached = false;
    if (!api.isDestroyed()) for (const name of events) api.removeEventListener(name, send);
  };
  const send = async (event) => {
    if (!live() || applying || !shouldSend()) return;
    try {
      const detail = { type: event.type, ...detailOf[event.type]?.(event) };
      const data = await queryEndpoint(experimental, gridStateOf(api, detail));
      if (!live()) return;
      if (typeof data?.error === "string") throw new Error(data.error);
      if (!onAnswer || !data || typeof data !== "object" || (!Array.isArray(data) && !Object.keys(data).length)) return;
      applying = true;
      try {
        onAnswer(data);
      } finally {
        applying = false;
      }
    } catch (error) {
      if (!live()) return;
      const reason = error instanceof Error ? error.message : String(error);
      const text = NO_BODY.test(reason) ? `Grid events are off for this card: ${reason}.` : reason;
      if (NO_BODY.test(reason)) detach();
      try {
        await experimental?.invoke?.("core:ui:notify", { level: "warning", text });
      } catch {}
    }
  };
  for (const name of events) api.addEventListener(name, send);
  return detach;
}
