import { createCard, currentCard } from "./card.js";
import { exportsFor } from "./exports.js";
import { DEFAULT_TABLE, parseData } from "./rows.js";
import { engineSource } from "./source.js";
import { createBatcher, statusText } from "./stream.js";

export default {
  initialize() {
    return exportsFor(currentCard);
  },

  async render({ model, el, signal, experimental }) {
    const card = await createCard({ model, el, signal, experimental, makeSource: engineSource, hasStatus: true });
    let queue = Promise.resolve();
    let release;
    const ready = new Promise((resolve) => {
      release = resolve;
    });

    const report = (error) => {
      const text = error?.message ?? String(error);
      if (card.isLoaded()) card.notify("error", text);
      else card.show(text);
    };

    const definition = () => model.get("definition") ?? {};

    const create = async (operation) => {
      const form = operation.table === DEFAULT_TABLE ? operation.rows ?? [] : { tables: { [operation.table]: operation.rows ?? [] } };
      const parsed = parseData(form, definition());
      const spec = parsed.tables?.get(operation.table);
      if (!spec || !Object.keys(spec.schema).length) return false;
      const added = await card.source.tables.add(operation.table, spec);
      if (added) {
        card.source.setSchemas(new Map([...card.source.schemas(), [operation.table, spec.schema]]));
        await card.reapply();
      }
      return added;
    };

    const batcher = createBatcher({
      apply: async (operations) => {
        await ready;
        for (const operation of operations) {
          if (await card.source.tables.operate(operation)) continue;
          if (operation.op !== "remove") await create(operation);
        }
      },
    });

    const load = async () => {
      await batcher.flush();
      const data = model.get("data");
      const parsed = parseData(data === null || data === undefined ? [] : data, definition());
      if (parsed.error) return report(new Error(parsed.error));
      if (parsed.tables.size === 0 || [...parsed.tables.values()].every((spec) => !Object.keys(spec.schema).length)) {
        card.show("Waiting for data…");
        release();
        return;
      }
      await card.refresh(parsed);
      release();
    };

    const onData = () => {
      queue = queue.then(load).catch(report);
    };

    const onEvent = (event) => {
      if (event?.kind !== "workspace-event") return;
      if (event.name === "stream-status") card.say(statusText(event), event.state === "live");
      else if (event.name === "stream" && Array.isArray(event.messages)) for (const message of event.messages) batcher.push(message);
    };

    model.on("change:data", onData);
    model.on("msg:custom", onEvent);
    signal.addEventListener("abort", () => {
      model.off("change:data", onData);
      model.off("msg:custom", onEvent);
      batcher.stop();
    });
    onData();
  },
};
