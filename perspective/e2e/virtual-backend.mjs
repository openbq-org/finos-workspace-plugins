import * as perspective from "@perspective-dev/client";
import { trades } from "./data.mjs";

export async function createBackend() {
  const table = await perspective.table(
    { trade_id: "integer", symbol: "string", desk: "string", side: "string", quantity: "integer", price: "float", notional: "float", trade_date: "date", traded_at: "datetime" },
    { name: "trades", index: "trade_id" },
  );
  await table.update(trades);
  const sessions = new Map();
  const stats = { calls: 0, concurrent: 0, maxConcurrent: 0, closed: 0 };
  const backend = async ({ route, args }) => {
    if (route === "close") {
      sessions.get(args.session)?.session.close();
      sessions.delete(args.session);
      stats.closed += 1;
      return { closed: true };
    }
    stats.calls += 1;
    stats.concurrent += 1;
    stats.maxConcurrent = Math.max(stats.maxConcurrent, stats.concurrent);
    try {
      let entry = sessions.get(args.session);
      if (!entry) {
        const responses = [];
        entry = { responses, session: await perspective.make_session(async (bytes) => void responses.push(bytes.slice())) };
        sessions.set(args.session, entry);
      }
      entry.responses.length = 0;
      for (const text of JSON.parse(args.messages)) await entry.session.handle_request(Buffer.from(text, "base64"));
      return { messages: entry.responses.map((bytes) => Buffer.from(bytes).toString("base64")) };
    } finally {
      stats.concurrent -= 1;
    }
  };
  const stop = async () => {
    for (const { session } of sessions.values()) session.close();
    sessions.clear();
    await table.delete({ lazy: false }).catch(() => table.delete());
  };
  return { backend, stats, stop };
}
