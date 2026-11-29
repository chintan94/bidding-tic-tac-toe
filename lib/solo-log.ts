import { chipPool, type Game } from "./game";
import { initialToken } from "./review";

const prefix = "bid-line-move/";
const pending = new Map<string, string>();
const sending = new Set<string>();

async function send(key: string, body: string) {
  if (sending.has(key)) return;
  sending.add(key);
  try {
    const res = await fetch("/api/games", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body, keepalive: true,
    });
    if (res.ok) {
      pending.delete(key);
      localStorage.removeItem(key);
    }
  } catch {
    // Retain the snapshot and retry when the tab regains connectivity.
  } finally {
    sending.delete(key);
  }
}

export function retrySoloLogs() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const body = localStorage.getItem(key);
      if (body) pending.set(key, body);
    }
  } catch { /* Private browsing may disable storage. */ }
  for (const [key, body] of pending) void send(key, body);
}

export function logSolo(id: string, game: Game) {
  const key = prefix + id + "/" + game.history.length + (game.turn ? "-bid" : "-move");
  const body = JSON.stringify({
    id, stack: chipPool(game) / 2, token: initialToken(game), rounds: game.history,
  });
  pending.set(key, body);
  try { localStorage.setItem(key, body); } catch { /* Use the in-memory queue. */ }
  void send(key, body);
}
