export const MAX_ARGUMENT_CHARACTERS = 30_000;

export const toBase64 = (bytes) => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};

export const fromBase64 = (text) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

export const newSessionId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

export function createTransport({ invoke, engine, session, pacer, timeout, refuse, extra = {} }) {
  let client = null;
  const queue = [];
  let waiting = false;

  const take = () => {
    waiting = false;
    const batch = [];
    let size = 2;
    while (queue.length && (!batch.length || size + queue[0].text.length + 3 <= MAX_ARGUMENT_CHARACTERS)) {
      const item = queue.shift();
      size += item.text.length + 3;
      batch.push(item);
    }
    if (queue.length) schedule();
    return batch;
  };

  function schedule() {
    if (waiting) return;
    waiting = true;
    let batch = null;
    pacer
      .run(async () => {
        batch ??= take();
        const [value] = await invoke("core:backend:call", { route: "request", args: { engine, session, ...extra, messages: JSON.stringify(batch.map((item) => item.text)) } }, { timeout });
        return value;
      })
      .then(
        async (answer) => {
          for (const message of answer.messages) await client.handle_response(fromBase64(message));
          for (const item of batch) item.resolve();
        },
        (error) => {
          const refused = refuse(error);
          for (const item of batch ?? take()) item.reject(refused);
        },
      );
  }

  return {
    bind(opened) {
      client = opened;
    },
    send(bytes) {
      return new Promise((resolve, reject) => {
        queue.push({ text: toBase64(bytes), resolve, reject });
        schedule();
      });
    },
    close: () =>
      pacer
        .run(() => invoke("core:backend:call", { route: "close", args: { engine, session } }, { timeout }))
        .catch(() => undefined),
  };
}
