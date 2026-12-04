import { isRowsView } from "./rows.js";
import streaming from "./streaming.js";
import table from "./table.js";
import server from "./server.js";
import virtual from "./virtual.js";

export const WIDGETS = { table, streaming, virtual, websocket: server };

let widget = null;
let rows = false;

export default {
  initialize(args) {
    const id = args.model.get("meta")?.widgetId;
    if (!WIDGETS[id]) throw new Error("This plugin has no widget by that id.");
    rows = isRowsView(id, args.model.get("data"), args.model.get("definition"));
    widget = rows ? WIDGETS.table : WIDGETS[id];
    return widget.initialize(args);
  },
  render(args) {
    return widget.render({ ...args, rows });
  },
};
