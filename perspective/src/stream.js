import { DEFAULT_TABLE, flattenRow, isPlainObject } from "./rows.js";

export const FLUSH_MS = 150;

export function statusText(event) {
  if (event?.state === "live") return "Live";
  if (event?.state === "retrying") return `Disconnected, retrying in ${event.retryIn} s`;
  if (event?.state === "closed") return "Closed";
  return "Connecting…";
}

function rowsOf(value) {
  return Array.isArray(value) ? value.filter(isPlainObject).map((row) => flattenRow(row)) : null;
}

export function operationOf(message) {
  if (!isPlainObject(message)) return null;
  const table = typeof message.table === "string" ? message.table : DEFAULT_TABLE;
  if (message.op === "snapshot" || message.op === "upsert") {
    const rows = rowsOf(message.rows);
    return rows ? { op: message.op, table, rows } : null;
  }
  if (message.op === "remove" && Array.isArray(message.ids)) return { op: "remove", table, ids: message.ids };
  return null;
}

export function coalesce(operations) {
  const out = [];
  for (const operation of operations) {
    if (operation.op === "snapshot") {
      for (let i = out.length - 1; i >= 0; i--) if (out[i].table === operation.table) out.splice(i, 1);
      out.push({ ...operation });
      continue;
    }
    const last = out.at(-1);
    if (last && last.table === operation.table && last.op === operation.op) {
      if (operation.op === "upsert") last.rows = [...last.rows, ...operation.rows];
      else last.ids = [...last.ids, ...operation.ids];
    } else out.push({ ...operation });
  }
  return out;
}

export function createBatcher({ apply, delay = FLUSH_MS, schedule = setTimeout, cancel = clearTimeout }) {
  let queue = [];
  let timer;
  let running = Promise.resolve();

  const flush = () => {
    cancel(timer);
    timer = undefined;
    if (!queue.length) return running;
    const batch = coalesce(queue);
    queue = [];
    running = running.then(() => apply(batch)).catch(() => {});
    return running;
  };

  return {
    push(message) {
      const operation = operationOf(message);
      if (!operation) return false;
      queue.push(operation);
      timer ??= schedule(flush, delay);
      return true;
    },
    flush,
    pending: () => queue.length,
    stop() {
      cancel(timer);
      timer = undefined;
      queue = [];
    },
  };
}
