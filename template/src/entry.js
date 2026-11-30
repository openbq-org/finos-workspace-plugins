// The AFM module Workspace loads into the widget's frame. render() draws the card and keeps it
// current; everything it starts must stop when `signal` aborts.

const TOKENS = ["background", "foreground", "border", "accent", "brand-main"];

export function text(data) {
  if (data === undefined || data === null) return "No data";
  return typeof data === "string" ? data : JSON.stringify(data, null, 2);
}

export default {
  async render({ model, el, signal }) {
    el.classList.add("wp-host");
    const body = document.createElement("pre");
    body.className = "wp-body";
    el.replaceChildren(body);

    const paint = () => {
      body.textContent = text(model.get("data"));
    };
    const applyTheme = () => {
      const theme = model.get("theme");
      const tokens = theme?.tokens ?? {};
      el.dataset.mode = theme?.mode === "light" ? "light" : "dark";
      for (const token of TOKENS) {
        if (tokens[token]) el.style.setProperty(`--ws-${token}`, tokens[token]);
        else el.style.removeProperty(`--ws-${token}`);
      }
    };

    applyTheme();
    paint();
    model.on("change:data", paint);
    model.on("change:theme", applyTheme);

    signal.addEventListener("abort", () => {
      model.off("change:data", paint);
      model.off("change:theme", applyTheme);
      el.replaceChildren();
    });
  },
};
