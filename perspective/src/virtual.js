import { CALL_TIMEOUT, ENGINES, refuse } from "./backend-routes.js";
import { createCard, currentCard } from "./card.js";
import { openRemoteClient } from "./engine.js";
import { exportsFor } from "./exports.js";
import { createPacer } from "./pace.js";
import { createTransport, newSessionId } from "./transport.js";

export default {
  initialize() {
    return exportsFor(currentCard);
  },

  async render({ model, el, signal, experimental }) {
    let hosted = [];
    const schemas = new Map();
    let client = null;
    let transport = null;

    const makeSource = async ({ invoke }) => {
      const definition = model.get("definition") ?? {};
      if (!ENGINES.includes(definition.engine)) throw new Error("The widget's definition names no engine: duckdb or clickhouse.");
      if (typeof definition.table !== "string" || !definition.table) throw new Error("The widget's definition names no table.");
      const extra = {};
      if (definition.features) extra.features = JSON.stringify(definition.features);
      if (definition.pageSize !== undefined) extra.page_size = definition.pageSize;
      transport = createTransport({ invoke, engine: definition.engine, session: newSessionId(), pacer: createPacer(), timeout: CALL_TIMEOUT, refuse, extra });
      return {
        async open() {
          client = await openRemoteClient(invoke, transport);
          transport.bind(client);
          return client;
        },
        async attach(opened) {
          hosted = await opened.get_hosted_table_names();
          if (!hosted.includes(definition.table)) throw new Error(`The data source has no table ${definition.table}.`);
          schemas.set(definition.table, await (await opened.open_table(definition.table)).schema());
        },
        hosted: () => hosted,
        schemas: () => schemas,
        setSchemas() {},
        tableOf: async (name) => client.open_table(name),
        dispose: async () => transport.close(),
      };
    };

    const card = await createCard({ model, el, signal, experimental, makeSource });

    const onEvent = async (event) => {
      if (event?.kind === "workspace-event" && event.name === "refresh") await card.reapply();
    };
    model.on("msg:custom", onEvent);
    signal.addEventListener("abort", () => model.off("msg:custom", onEvent));
    await card.begin();
  },
};
