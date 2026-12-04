import { createCard, currentCard } from "./card.js";
import { exportsFor } from "./exports.js";
import { parseData, splitArtifact } from "./rows.js";
import { engineSource } from "./source.js";

export default {
  initialize() {
    return exportsFor(currentCard);
  },

  async render({ model, el, signal, experimental, rows = false }) {
    const card = await createCard({ model, el, signal, experimental, makeSource: engineSource, rows });
    let queue = Promise.resolve();

    const report = (error) => {
      const text = error?.message ?? String(error);
      if (card.isLoaded()) card.notify("error", text);
      else card.show(text);
    };

    const load = async () => {
      const { data, view } = splitArtifact(model.get("data"));
      card.setView(view);
      const parsed = parseData(data, card.definition());
      if (parsed.empty) return card.show("Waiting for data…");
      if (parsed.error) return report(new Error(parsed.error));
      await card.refresh(parsed);
    };

    const onData = () => {
      queue = queue.then(load).catch(report);
    };

    model.on("change:data", onData);
    signal.addEventListener("abort", () => model.off("change:data", onData));
    onData();
  },
};
