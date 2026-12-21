import { createHash } from "node:crypto";
import {
  countLiveRecords,
  deleteRecordSync,
  pruneExpiredRecords,
  readRecordSync,
  upsertRecordSync,
} from "./sqlite-store.mjs";

export const ROOM_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const MAX_ACTIVE_ROOMS = 10_000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const HUB_KEY = "__bidLineRoomHub";

export function hashPlayerToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function projectGameView(game) {
  const { bids, ...publicState } = game;
  return {
    ...publicState,
    locked: { X: bids.X !== null, O: bids.O !== null },
  };
}

export function roomSnapshot(room, side, opponentConnected = false) {
  const state = room.state;
  return {
    code: room.code,
    joined: !!room.guest,
    version: room.version,
    side,
    game: projectGameView(state.game),
    match: state.match,
    again: state.again,
    opponentConnected,
  };
}

function roomPath(code) {
  return `rooms/${code}.json`;
}

class RoomHub {
  constructor() {
    /** @type {Map<string, any>} */
    this.rooms = new Map();
    /** @type {Map<string, Set<{ id: string, playerHash: string, side: string, send: (msg: any) => void, close: (code?: number, reason?: string) => void }>>} */
    this.subscribers = new Map();
    /** @type {Map<string, Promise<unknown>>} */
    this.locks = new Map();
    /** @type {((room: any) => Promise<void> | void) | null} */
    this.archiveFlusher = null;
    this.maxActiveRooms = MAX_ACTIVE_ROOMS;
    this.sweeper = setInterval(() => this.sweepExpired(), SWEEP_INTERVAL_MS);
    if (typeof this.sweeper.unref === "function") {
      this.sweeper.unref();
    }
  }

  /**
   * Serialize all mutations on a given room code so concurrent actions never race.
   */
  withRoomLock(code, fn) {
    const previous = this.locks.get(code) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(fn);
    const tracked = next.finally(() => {
      if (this.locks.get(code) === tracked) {
        this.locks.delete(code);
      }
    });
    this.locks.set(code, tracked);
    return next;
  }

  /**
   * Load an active room from memory, falling back to SQLite for restart recovery.
   */
  getRoom(code, now = Date.now()) {
    const cached = this.rooms.get(code);
    if (cached) {
      if (cached.expires <= now) {
        this.evictRoom(code, "This room has expired or the code is incorrect.");
        return null;
      }
      return cached;
    }
    const stored = readRecordSync(roomPath(code));
    const room = stored?.value;
    if (!room || room.expires <= now) {
      if (stored) deleteRecordSync(roomPath(code));
      return null;
    }
    this.rooms.set(code, room);
    return room;
  }

  /**
   * Persist room state to SQLite first, then update in-memory cache on success.
   */
  saveRoom(room) {
    upsertRecordSync(roomPath(room.code), room, room.expires);
    this.rooms.set(room.code, room);
  }

  /**
   * Whether another room may be created without passing MAX_ACTIVE_ROOMS,
   * counting rooms in memory and unexpired rooms persisted in SQLite.
   */
  hasRoomCapacity(now = Date.now()) {
    return (
      this.rooms.size < this.maxActiveRooms &&
      countLiveRecords("rooms/", now) < this.maxActiveRooms
    );
  }

  /**
   * Check whether a specific side currently has an active WebSocket subscriber.
   */
  isSideConnected(code, side) {
    const subs = this.subscribers.get(code);
    if (!subs) return false;
    for (const client of subs) {
      if (client.side === side) return true;
    }
    return false;
  }

  opponentSide(side) {
    return side === "X" ? "O" : "X";
  }

  snapshotFor(room, side) {
    return roomSnapshot(
      room,
      side,
      this.isSideConnected(room.code, this.opponentSide(side)),
    );
  }

  /**
   * Subscribe an authenticated WebSocket client to a room and notify presence.
   */
  subscribe(code, client) {
    let subs = this.subscribers.get(code);
    if (!subs) {
      subs = new Set();
      this.subscribers.set(code, subs);
    }
    subs.add(client);
    this.broadcastPresence(code, client.id);
    return () => {
      const current = this.subscribers.get(code);
      if (!current) return;
      current.delete(client);
      if (current.size === 0) {
        this.subscribers.delete(code);
      } else {
        this.broadcastPresence(code);
      }
    };
  }

  broadcastPresence(code, excludeClientId = null) {
    const subs = this.subscribers.get(code);
    if (!subs || subs.size === 0) return;
    for (const client of subs) {
      if (excludeClientId && client.id === excludeClientId) continue;
      const opponentConnected = this.isSideConnected(
        code,
        this.opponentSide(client.side),
      );
      try {
        client.send({ type: "presence", opponentConnected });
      } catch {
        // Ignore send errors on closing sockets.
      }
    }
  }

  /**
   * Push the latest room state to every WebSocket subscriber in the room.
   */
  broadcastRoom(room) {
    const subs = this.subscribers.get(room.code);
    if (!subs || subs.size === 0) return;
    for (const client of subs) {
      try {
        client.send({
          type: "state",
          room: this.snapshotFor(room, client.side),
        });
      } catch {
        // Ignore send errors on closing sockets.
      }
    }
  }

  setArchiveFlusher(fn) {
    this.archiveFlusher = fn;
  }

  async flushPendingArchive(code) {
    if (!this.archiveFlusher) return false;
    return this.withRoomLock(code, async () => {
      const existing = this.rooms.get(code);
      if (!existing?.state?.needsLog || !existing.state.id) return false;
      const room = structuredClone(existing);
      try {
        await this.archiveFlusher(room);
        delete room.state.needsLog;
        this.saveRoom(room);
        return true;
      } catch {
        return false;
      }
    });
  }

  evictRoom(code, reason = "This room has expired.") {
    const existing = this.rooms.get(code);
    if (existing?.state?.needsLog && existing.state.id && this.archiveFlusher) {
      const pending = structuredClone(existing);
      void Promise.resolve(this.archiveFlusher(pending)).catch(() => {});
    }
    this.rooms.delete(code);
    deleteRecordSync(roomPath(code));
    const subs = this.subscribers.get(code);
    if (subs) {
      for (const client of subs) {
        try {
          client.send({ type: "expired", error: reason });
          client.close(4004, "Room expired");
        } catch {
          // Ignore close errors.
        }
      }
      this.subscribers.delete(code);
    }
  }

  sweepExpired(now = Date.now()) {
    let evicted = 0;
    for (const [code, room] of this.rooms) {
      if (room.expires <= now) {
        this.evictRoom(code);
        evicted++;
      } else if (room.state?.needsLog && room.state?.id && this.archiveFlusher) {
        void this.flushPendingArchive(code);
      }
    }
    const dbPruned = pruneExpiredRecords(now);
    return { evicted, dbPruned };
  }

  activeStats() {
    let connections = 0;
    for (const subs of this.subscribers.values()) {
      connections += subs.size;
    }
    return {
      activeRooms: this.rooms.size,
      activeConnections: connections,
    };
  }

  resetForTests() {
    for (const subs of this.subscribers.values()) {
      for (const client of subs) {
        try {
          client.close(1001, "Reset");
        } catch {
          // Ignore.
        }
      }
    }
    this.subscribers.clear();
    this.rooms.clear();
    this.locks.clear();
    this.archiveFlusher = null;
    this.maxActiveRooms = MAX_ACTIVE_ROOMS;
  }
}

export function getRoomHub() {
  if (!globalThis[HUB_KEY]) {
    globalThis[HUB_KEY] = new RoomHub();
  }
  return globalThis[HUB_KEY];
}
