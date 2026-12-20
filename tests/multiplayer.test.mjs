import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { WebSocket } from "ws";

const tempDir = mkdtempSync(join(tmpdir(), "bid-line-test-"));
process.env.DATA_DIR = tempDir;

const {
  acknowledgePaths,
  checkpointDatabase,
  closeDatabase,
  pruneExpiredRecords,
  queuedPaths,
  readRecord,
  writeRecord,
} = await import("../lib/sqlite-store.mjs");
const { getRoomHub, hashPlayerToken, ROOM_LIFETIME_MS } = await import(
  "../lib/room-hub.mjs"
);
const { attachRoomWebSockets } = await import("../server.mjs");

function waitForMessage(ws, predicate = () => true, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Timed out waiting for WS message")),
      timeoutMs,
    );
    const handler = (raw) => {
      const msg = JSON.parse(String(raw));
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off("message", handler);
        resolve(msg);
      }
    };
    ws.on("message", handler);
  });
}

function waitForClose(ws, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Timed out waiting for WS close")),
      timeoutMs,
    );
    ws.once("close", (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: String(reason) });
    });
  });
}

function openWs(port, headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/rooms`, { headers });
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function makeRoom(code, hostHash, guestHash = null, expires = Date.now() + ROOM_LIFETIME_MS) {
  return {
    code,
    host: hostHash,
    guest: guestHash,
    version: 0,
    expires,
    state: {
      match: 1,
      again: [],
      game: {
        board: Array(9).fill(null),
        chips: { X: 100, O: 100 },
        priority: "X",
        bids: { X: null, O: null },
        turn: null,
        result: null,
        line: [],
        history: [],
      },
    },
  };
}

describe("SQLite store persistence and concurrency", () => {
  after(() => {
    closeDatabase();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("enforces create-only and optimistic concurrency tags", async () => {
    const tag1 = await writeRecord("feedback/test-1.json", { ok: true });
    assert.ok(tag1);
    const dup = await writeRecord("feedback/test-1.json", { ok: false });
    assert.equal(dup, null);

    const stale = await writeRecord("feedback/test-1.json", { ok: 2 }, "wrong-tag");
    assert.equal(stale, null);

    const tag2 = await writeRecord("feedback/test-1.json", { ok: 2 }, tag1);
    assert.ok(tag2);
    assert.notEqual(tag2, tag1);

    const read = await readRecord("feedback/test-1.json");
    assert.deepEqual(read.value, { ok: 2 });
    assert.equal(read.tag, tag2);
  });

  it("queues and acknowledges move-queue snapshots atomically", async () => {
    const id = randomUUID();
    const p1 = `move-queue/solo/${id}/1.json`;
    const p2 = `move-queue/friend/${id}/2.json`;
    await writeRecord(p1, { id, mode: "solo", revision: 1, rounds: [] });
    await writeRecord(p2, { id, mode: "friend", revision: 2, rounds: [] });

    const paths = await queuedPaths(10);
    assert.ok(paths.includes(p1));
    assert.ok(paths.includes(p2));

    await acknowledgePaths([p1, p2]);
    const remaining = await queuedPaths(10);
    assert.ok(!remaining.includes(p1));
    assert.ok(!remaining.includes(p2));
  });

  it("prunes expired records", async () => {
    const past = Date.now() - 10_000;
    const hub = getRoomHub();
    const expiredRoom = makeRoom("EXPRD2", hashPlayerToken(randomUUID()), null, past);
    hub.saveRoom(expiredRoom);
    const pruned = pruneExpiredRecords(Date.now());
    assert.ok(pruned >= 1);
    assert.equal(await readRecord("rooms/EXPRD2.json"), null);
  });
});

describe("WebSocket real-time rooms, reconnects, expiry, and restart recovery", () => {
  let server;
  let wss;
  let port;

  before(async () => {
    server = createServer((_req, res) => {
      res.writeHead(404).end();
    });
    wss = attachRoomWebSockets(server);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  after(async () => {
    getRoomHub().resetForTests();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    checkpointDatabase();
  });

  it("pushes real-time state updates and presence to both players", async () => {
    const hub = getRoomHub();
    const hostToken = randomUUID();
    const guestToken = randomUUID();
    const code = "LIVE22";
    const room = makeRoom(code, hashPlayerToken(hostToken), hashPlayerToken(guestToken));
    hub.saveRoom(room);

    const wsX = await openWs(port);
    const initialX = waitForMessage(wsX, (m) => m.type === "state");
    wsX.send(JSON.stringify({ type: "auth", code, token: hostToken }));
    const stateX = await initialX;
    assert.equal(stateX.room.side, "X");
    assert.equal(stateX.room.opponentConnected, false);

    // Guest connects -> Host receives presence=true immediately.
    const presenceForX = waitForMessage(
      wsX,
      (m) => m.type === "presence" && m.opponentConnected === true,
    );
    const wsO = await openWs(port);
    const initialO = waitForMessage(wsO, (m) => m.type === "state");
    wsO.send(JSON.stringify({ type: "auth", code, token: guestToken }));
    const stateO = await initialO;
    assert.equal(stateO.room.side, "O");
    assert.equal(stateO.room.opponentConnected, true);
    await presenceForX;

    // Broadcast a room mutation -> both players receive updated version instantaneously.
    const nextForX = waitForMessage(wsX, (m) => m.type === "state" && m.room.version === 1);
    const nextForO = waitForMessage(wsO, (m) => m.type === "state" && m.room.version === 1);
    await hub.withRoomLock(code, () => {
      const r = hub.getRoom(code);
      r.state.game.bids.X = 12;
      r.version++;
      hub.saveRoom(r);
      hub.broadcastRoom(r);
    });
    const [mX, mO] = await Promise.all([nextForX, nextForO]);
    assert.equal(mX.room.game.locked.X, true);
    assert.equal(mO.room.game.locked.X, true);
    // Secret bid amount must never leak in the public view.
    assert.equal(mO.room.game.bids, undefined);

    // Guest disconnects -> Host receives presence=false.
    const disconnectForX = waitForMessage(
      wsX,
      (m) => m.type === "presence" && m.opponentConnected === false,
    );
    wsO.close();
    await disconnectForX;
    wsX.close();
  });

  it("serializes concurrent mutations per room without lost updates", async () => {
    const hub = getRoomHub();
    const code = "LOCK33";
    const room = makeRoom(code, hashPlayerToken(randomUUID()), hashPlayerToken(randomUUID()));
    hub.saveRoom(room);

    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        hub.withRoomLock(code, async () => {
          const r = hub.getRoom(code);
          const before = r.version;
          await new Promise((res) => setTimeout(res, idx % 3));
          r.version = before + 1;
          hub.saveRoom(r);
        }),
      ),
    );

    assert.equal(hub.getRoom(code).version, 10);
  });

  it("recovers active rooms from SQLite after a simulated server restart", async () => {
    const hub = getRoomHub();
    const hostToken = randomUUID();
    const code = "RST444";
    const room = makeRoom(code, hashPlayerToken(hostToken), null);
    room.version = 7;
    hub.saveRoom(room);

    // Simulate process restart by clearing the in-memory room map completely.
    hub.rooms.clear();
    assert.equal(hub.rooms.has(code), false);

    // Reconnecting via WebSocket must transparently reload the room from SQLite.
    const ws = await openWs(port);
    const statePromise = waitForMessage(ws, (m) => m.type === "state");
    ws.send(JSON.stringify({ type: "auth", code, token: hostToken }));
    const msg = await statePromise;
    assert.equal(msg.room.code, code);
    assert.equal(msg.room.version, 7);
    assert.equal(msg.room.side, "X");
    ws.close();
  });

  it("evicts expired rooms and closes active sockets with code 4004", async () => {
    const hub = getRoomHub();
    const hostToken = randomUUID();
    const code = "TTL555";
    const room = makeRoom(code, hashPlayerToken(hostToken), null);
    hub.saveRoom(room);

    const ws = await openWs(port);
    const initial = waitForMessage(ws, (m) => m.type === "state");
    ws.send(JSON.stringify({ type: "auth", code, token: hostToken }));
    await initial;

    const expiredMsg = waitForMessage(ws, (m) => m.type === "expired");
    const closed = waitForClose(ws);
    room.expires = Date.now() - 1000;
    hub.sweepExpired(Date.now());

    await expiredMsg;
    const { code: closeCode } = await closed;
    assert.equal(closeCode, 4004);
    assert.equal(hub.getRoom(code), null);
  });

  it("rejects unauthorized seat tokens and cross-origin upgrades", async () => {
    const hub = getRoomHub();
    const hostToken = randomUUID();
    const intruderToken = randomUUID();
    const code = "AUTH66";
    hub.saveRoom(makeRoom(code, hashPlayerToken(hostToken), hashPlayerToken(randomUUID())));

    const ws = await openWs(port);
    const closed = waitForClose(ws);
    ws.send(JSON.stringify({ type: "auth", code, token: intruderToken }));
    const { code: closeCode } = await closed;
    assert.equal(closeCode, 4003);

    await assert.rejects(
      openWs(port, { Origin: "https://evil.example.com" }),
      /403/,
    );
  });

  it("flushes pending archive logs on WebSocket sync and before room expiry", async () => {
    const hub = getRoomHub();
    const hostToken = randomUUID();
    const code = "ARC777";
    const room = makeRoom(code, hashPlayerToken(hostToken), hashPlayerToken(randomUUID()));
    room.state.id = randomUUID();
    room.state.needsLog = true;
    hub.saveRoom(room);

    const flushed = [];
    hub.setArchiveFlusher(async (pendingRoom) => {
      flushed.push(pendingRoom.state.id);
    });

    const ws = await openWs(port);
    const initial = waitForMessage(ws, (m) => m.type === "state");
    ws.send(JSON.stringify({ type: "auth", code, token: hostToken }));
    await initial;

    const synced = waitForMessage(ws, (m) => m.type === "state");
    ws.send(JSON.stringify({ type: "sync" }));
    await synced;
    // Allow locked flush promise to settle.
    await hub.withRoomLock(code, () => {});
    assert.deepEqual(flushed, [room.state.id]);
    assert.equal(hub.getRoom(code).state.needsLog, undefined);
    ws.close();

    // Also verify expiry flushes an unarchived room before evicting it.
    const expCode = "ARC888";
    const expRoom = makeRoom(expCode, hashPlayerToken(hostToken), null);
    expRoom.state.id = randomUUID();
    expRoom.state.needsLog = true;
    expRoom.expires = Date.now() - 1000;
    hub.saveRoom(expRoom);
    hub.sweepExpired(Date.now());
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(flushed, [room.state.id, expRoom.state.id]);
  });
});
