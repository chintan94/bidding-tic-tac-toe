import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import next from "next";
import { WebSocket, WebSocketServer } from "ws";
import {
  CLIENT_ADDRESS_HEADER,
  resolveClientAddress,
} from "./lib/rate-limit.mjs";
import { getRoomHub, hashPlayerToken } from "./lib/room-hub.mjs";
import { checkpointDatabase, closeDatabase } from "./lib/sqlite-store.mjs";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "0.0.0.0";
const port = Number(process.env.PORT || 3000);
const HEARTBEAT_MS = 30_000;
const AUTH_TIMEOUT_MS = 10_000;

function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  try {
    const parsed = new URL(origin);
    if (host && parsed.host === String(host).split(",")[0].trim()) return true;
  } catch {
    return false;
  }
  const extra = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return extra.includes(origin);
}

// Overwrite any client-supplied value so routes only see the trusted address.
export function stampClientAddress(req) {
  req.headers[CLIENT_ADDRESS_HEADER] = resolveClientAddress(req);
}

export function attachRoomWebSockets(server) {
  const hub = getRoomHub();
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
  });

  server.on("upgrade", (req, socket, head) => {
    let pathname = "";
    try {
      pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== "/ws/rooms") {
      // Let Next.js dev HMR handle its own upgrade path in development.
      if (!dev) socket.destroy();
      return;
    }
    if (!isAllowedOrigin(req)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws) => {
    let alive = true;
    let authed = false;
    let unsubscribe = null;
    let currentCode = null;
    let currentSide = null;
    const clientId = randomUUID();

    const sendJson = (payload) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    const authTimer = setTimeout(() => {
      if (!authed) {
        ws.close(4001, "Authentication timeout");
      }
    }, AUTH_TIMEOUT_MS);

    ws.on("pong", () => {
      alive = true;
    });

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        sendJson({ type: "error", error: "Invalid message format." });
        return;
      }
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "ping") {
        sendJson({ type: "pong" });
        return;
      }

      if (msg.type === "auth") {
        const code = typeof msg.code === "string" ? msg.code.trim().toUpperCase() : "";
        const token = typeof msg.token === "string" ? msg.token : "";
        if (!/^[A-Z2-9]{6}$/.test(code) || !/^[a-f\d-]{36}$/i.test(token)) {
          sendJson({ type: "error", error: "Invalid room credentials." });
          ws.close(4003, "Invalid credentials");
          return;
        }
        const playerHash = hashPlayerToken(token);
        const room = hub.getRoom(code);
        if (!room) {
          sendJson({
            type: "expired",
            error: "This room has expired or the code is incorrect.",
          });
          ws.close(4004, "Room not found");
          return;
        }
        const side =
          room.host === playerHash ? "X" : room.guest === playerHash ? "O" : null;
        if (!side) {
          sendJson({
            type: "error",
            error: room.guest
              ? "Both seats in this room are taken."
              : "Join the room to play.",
          });
          ws.close(4003, "Not seated");
          return;
        }
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        clearTimeout(authTimer);
        authed = true;
        currentCode = code;
        currentSide = side;
        unsubscribe = hub.subscribe(code, {
          id: clientId,
          playerHash,
          side,
          send: sendJson,
          close: (closeCode, reason) => ws.close(closeCode, reason),
        });
        sendJson({
          type: "state",
          room: hub.snapshotFor(room, side),
        });
        return;
      }

      if (msg.type === "sync" && authed && currentCode && currentSide) {
        const room = hub.getRoom(currentCode);
        if (!room) {
          sendJson({
            type: "expired",
            error: "This room has expired or the code is incorrect.",
          });
          ws.close(4004, "Room expired");
          return;
        }
        if (room.state?.needsLog) {
          void hub.flushPendingArchive(currentCode);
        }
        sendJson({
          type: "state",
          room: hub.snapshotFor(room, currentSide),
        });
      }
    });

    ws.on("close", () => {
      clearTimeout(authTimer);
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    });

    ws.on("error", () => {
      clearTimeout(authTimer);
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    });

    // Attach liveness marker for the heartbeat loop.
    ws._bidLineAlive = () => alive;
    ws._bidLineResetAlive = () => {
      alive = false;
    };
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (typeof ws._bidLineAlive === "function" && !ws._bidLineAlive()) {
        ws.terminate();
        continue;
      }
      if (typeof ws._bidLineResetAlive === "function") {
        ws._bidLineResetAlive();
      }
      ws.ping();
    }
  }, HEARTBEAT_MS);
  if (typeof heartbeat.unref === "function") {
    heartbeat.unref();
  }

  wss.on("close", () => {
    clearInterval(heartbeat);
  });

  return wss;
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href;

if (isEntrypoint) {
  const app = next({ dev, hostname, port });
  const handle = app.getRequestHandler();

  await app.prepare();

  const hub = getRoomHub();
  const server = createServer((req, res) => {
    stampClientAddress(req);
    if (req.method === "GET" && (req.url === "/health" || req.url === "/api/health")) {
      const stats = hub.activeStats();
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(
        JSON.stringify({
          ok: true,
          uptime: Math.floor(process.uptime()),
          ...stats,
        }),
      );
      return;
    }
    handle(req, res);
  });

  const wss = attachRoomWebSockets(server);

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down cleanly...`);
    for (const ws of wss.clients) {
      try {
        ws.close(1001, "Server restarting");
      } catch {
        // Ignore close errors.
      }
    }
    wss.close();
    server.close(() => {
      checkpointDatabase();
      closeDatabase();
      process.exit(0);
    });
    setTimeout(() => {
      checkpointDatabase();
      closeDatabase();
      process.exit(0);
    }, 5000).unref();
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  server.listen(port, hostname, () => {
    console.log(`Bid & Line listening on http://${hostname}:${port}`);
  });
}
