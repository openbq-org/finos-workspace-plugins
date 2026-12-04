const listeners = new Map();

export function createModel(initial) {
  const values = { ...initial };
  const emit = (event) => (listeners.get(event) ?? []).slice().forEach((callback) => callback());
  return {
    values,
    get: (name) => (values[name] === undefined ? undefined : structuredClone(values[name])),
    set(name, value) {
      values[name] = structuredClone(value);
      emit(`change:${name}`);
    },
    save_changes() {
      window.__saved += 1;
    },
    on(event, callback) {
      listeners.set(event, [...(listeners.get(event) ?? []), callback]);
    },
    off(event, callback) {
      listeners.set(event, (listeners.get(event) ?? []).filter((item) => item !== callback));
    },
    send() {},
    emit,
    push(name, value) {
      values[name] = structuredClone(value);
      emit(`change:${name}`);
    },
    message(content) {
      (listeners.get("msg:custom") ?? []).slice().forEach((callback) => callback(content, []));
    },
  };
}

const bytes = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

export function createExperimental() {
  return {
    async invoke(name, message) {
      window.__calls.push({ name, message });
      if (name === "core:asset:read") {
        const data = bytes(await window.readAsset(message.path));
        return [{ path: message.path, size: data.length }, [new DataView(data.buffer)]];
      }
      if (name === "core:backend:call") return [await window.backend({ route: message.route, args: message.args }), []];
      return [{}, []];
    },
  };
}

window.__calls = [];
window.__saved = 0;
window.__violations = [];
window.__errors = [];
document.addEventListener("securitypolicyviolation", (event) => window.__violations.push(`${event.effectiveDirective} ${event.blockedURI}`));
window.addEventListener("error", (event) => window.__errors.push(event.message));
window.addEventListener("unhandledrejection", (event) => window.__errors.push(String(event.reason?.message ?? event.reason)));

window.mount = async ({ widget, values }) => {
  const style = document.createElement("style");
  style.textContent = new TextDecoder().decode(bytes(await window.readAsset("entry.css")));
  document.head.append(style);
  const entry = (await import("http://host.test/entry.js")).default;
  const model = createModel({ meta: { widgetId: widget }, config: {}, params: {}, definition: {}, state: {}, theme: { mode: "light", tokens: {} }, ...values });
  const experimental = createExperimental();
  const controller = new AbortController();
  const el = document.getElementById("root");
  window.model = model;
  window.controller = controller;
  window.exports = await entry.initialize({ model, experimental, signal: controller.signal });
  await entry.render({ model, el, signal: controller.signal, experimental });
  window.__ready = true;
};
