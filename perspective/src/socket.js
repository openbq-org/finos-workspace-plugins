export const RETRY_MAX_MS = 15_000;

export const retryDelay = (attempt) => Math.min(1000 * 2 ** attempt, RETRY_MAX_MS);

export function describeAddress(address) {
  try {
    const { origin, pathname } = new URL(address);
    return origin + pathname;
  } catch {
    return "the server";
  }
}

export const addressOf = (data) => (data && typeof data.url === "string" && data.url ? data.url : null);

export function blockedMessage(blockedUri) {
  let origin = "the server";
  try {
    origin = new URL(blockedUri).origin;
  } catch {}
  return `The frame's policy does not allow a connection to ${origin}. A superuser has to add that address to connect-src in this plugin's policy.`;
}

export function createSocketTransport({ address, socket = (url) => new WebSocket(url), onState = () => {}, schedule = setTimeout, cancel = clearTimeout }) {
  let client = null;
  let current = null;
  let stopped = false;
  let attempt = 0;
  let timer;

  const retry = async (reconnect) => {
    timer = undefined;
    if (stopped || current) return;
    try {
      await reconnect();
    } catch {
      later(reconnect);
    }
  };

  function later(reconnect) {
    if (stopped) return;
    const delay = retryDelay(attempt);
    attempt += 1;
    onState({ state: "retrying", retryIn: Math.round(delay / 1000) });
    cancel(timer);
    timer = schedule(() => retry(reconnect), delay);
  }

  const connect = () =>
    new Promise((resolve, reject) => {
      cancel(timer);
      timer = undefined;
      const url = address();
      if (!url) {
        reject(new Error("The endpoint gave no address for the server."));
        return;
      }
      onState({ state: "connecting" });
      let ws;
      try {
        ws = socket(url);
      } catch {
        reject(new Error(`The address of the server, ${describeAddress(url)}, is not a WebSocket address.`));
        return;
      }
      ws.binaryType = "arraybuffer";
      let opened = false;
      ws.onopen = () => {
        opened = true;
        current = ws;
        attempt = 0;
        onState({ state: "live" });
        resolve();
      };
      ws.onmessage = (event) => {
        if (current === ws) client?.handle_response(event.data);
      };
      const lost = () => {
        ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
        if (current === ws) current = null;
        if (!opened) {
          reject(new Error(`The server at ${describeAddress(url)} did not accept the connection.`));
          return;
        }
        if (stopped) return;
        client?.handle_error("The connection to the server closed.", connect);
        later(connect);
      };
      ws.onclose = lost;
      ws.onerror = lost;
    });

  return {
    bind(opened) {
      client = opened;
    },
    connect,
    send(bytes) {
      if (!current) return Promise.reject(new Error("The connection to the server is not open."));
      current.send(bytes.slice().buffer);
      return Promise.resolve();
    },
    retryNow() {
      if (stopped || current) return;
      attempt = 0;
      connect().catch(() => later(connect));
    },
    connected: () => Boolean(current),
    close() {
      stopped = true;
      cancel(timer);
      timer = undefined;
      const closing = current;
      current = null;
      closing?.close();
    },
  };
}
