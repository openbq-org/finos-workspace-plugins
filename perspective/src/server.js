import { createCard, currentCard } from "./card.js";
import { openRemoteClient } from "./engine.js";
import { exportsFor } from "./exports.js";
import { addressOf, blockedMessage, createSocketTransport } from "./socket.js";
import { statusText } from "./stream.js";

export const ADDRESS_WAIT_MS = 30_000;

export default {
  initialize() {
    return exportsFor(currentCard);
  },

  async render({ model, el, signal, experimental }) {
    let hosted = [];
    let schemas = new Map();
    let client = null;
    let transport = null;
    let card = null;
    let state = { state: "connecting" };
    let blocked = null;

    document.addEventListener(
      "securitypolicyviolation",
      (event) => {
        if (String(event.violatedDirective).startsWith("connect-src")) blocked = event.blockedURI;
      },
      { signal },
    );

    const address = () => addressOf(model.get("data"));

    const waitForAddress = () =>
      address()
        ? Promise.resolve()
        : new Promise((resolve, reject) => {
            const done = () => {
              if (!address()) return;
              clearTimeout(timer);
              model.off("change:data", done);
              resolve();
            };
            const timer = setTimeout(() => {
              model.off("change:data", done);
              reject(new Error("The endpoint gave no address for the server: its answer needs a url."));
            }, ADDRESS_WAIT_MS);
            model.on("change:data", done);
            signal.addEventListener("abort", () => {
              clearTimeout(timer);
              model.off("change:data", done);
              resolve();
            });
          });

    const loadTables = async () => {
      hosted = await client.get_hosted_table_names();
      schemas = new Map(await Promise.all(hosted.map(async (name) => [name, await (await client.open_table(name)).schema()])));
    };

    const makeSource = async () => {
      await waitForAddress();
      transport = createSocketTransport({
        address,
        onState: (next) => {
          state = next;
          card?.say(statusText(next), next.state === "live");
        },
      });
      return {
        async open(invoke) {
          client = await openRemoteClient(invoke, transport);
          transport.bind(client);
          try {
            await transport.connect();
          } catch (error) {
            throw new Error(blocked ? blockedMessage(blocked) : error.message);
          }
          return client;
        },
        async attach(opened) {
          await loadTables();
          const wanted = (model.get("definition") ?? {}).table;
          if (!hosted.length) throw new Error("The server hosts no table.");
          if (wanted && !hosted.includes(wanted)) throw new Error(`The server hosts no table ${wanted}.`);
          opened.on_hosted_tables_update?.(() => loadTables().catch(() => {}));
        },
        hosted: () => hosted,
        schemas: () => schemas,
        setSchemas() {},
        tableOf: async (name) => client.open_table(name),
        dispose: async () => transport.close(),
      };
    };

    card = await createCard({ model, el, signal, experimental, makeSource, hasStatus: true });
    card.say(statusText(state), state.state === "live");

    const onData = () => {
      if (address()) transport.retryNow();
    };
    const onEvent = async (event) => {
      if (event?.kind === "workspace-event" && event.name === "refresh") await card.reapply();
    };
    model.on("change:data", onData);
    model.on("msg:custom", onEvent);
    signal.addEventListener("abort", () => {
      model.off("change:data", onData);
      model.off("msg:custom", onEvent);
    });
    await card.begin();
  },
};
