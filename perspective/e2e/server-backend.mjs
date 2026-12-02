import { createServer } from "node:http";
import * as perspective from "@perspective-dev/client";
import { WebSocketServer } from "ws";
import { trades } from "./data.mjs";

export async function createServerBackend({ token = "issued-for-the-user" } = {}) {
  const table = await perspective.table(
    { trade_id: "integer", symbol: "string", desk: "string", side: "string", quantity: "integer", price: "float", notional: "float", trade_date: "date", traded_at: "datetime" },
    { name: "trades", index: "trade_id" },
  );
  await table.update(trades);
  const sockets = new Set();
  const attempts = [];
  const sockets_ = new WebSocketServer({ noServer: true });
  const http = createServer();
  http.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url, "http://server.test");
    attempts.push({ token: url.searchParams.get("token"), origin: request.headers.origin ?? null });
    if (url.searchParams.get("token") !== token) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    sockets_.handleUpgrade(request, socket, head, async (ws) => {
      const session = await perspective.make_session(async (bytes) => void ws.send(bytes.slice()));
      sockets.add(ws);
      let closed = false;
      ws.on("message", (data) => {
        if (!closed) session.handle_request(new Uint8Array(data)).catch(() => {});
      });
      ws.on("close", () => {
        closed = true;
        sockets.delete(ws);
        try {
          session.close();
        } catch {}
      });
    });
  });
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address();
  return {
    port,
    attempts,
    table,
    open: () => sockets.size,
    drop: () => sockets.forEach((ws) => ws.terminate()),
    async stop() {
      sockets.forEach((ws) => ws.terminate());
      while (sockets.size) await new Promise((resolve) => setTimeout(resolve, 10));
      await new Promise((resolve) => http.close(resolve));
      await table.delete({ lazy: false }).catch(() => table.delete());
    },
  };
}
