import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, describe, it } from "node:test";

const tempDir = mkdtempSync(join(tmpdir(), "bid-line-limits-"));
process.env.DATA_DIR = tempDir;

const {
  closeDatabase,
  countLiveRecords,
  PUBLIC_RECORD_CAPS,
  PUBLIC_RECORD_TTL_DAYS,
  pruneExpiredRecords,
  queuedPaths,
  readRecord,
  RecordCapacityError,
  upsertRecordSync,
  writeRecord,
} = await import("../lib/sqlite-store.mjs");
const {
  CLIENT_ADDRESS_HEADER,
  RATE_LIMITS,
  normalizeAddress,
  rateLimitResponse,
  resetRateLimitsForTests,
  resolveClientAddress,
} = await import("../lib/rate-limit.mjs");
const { getRoomHub, hashPlayerToken, ROOM_LIFETIME_MS } = await import(
  "../lib/room-hub.mjs"
);
const { stampClientAddress } = await import("../server.mjs");

const DAY_MS = 86_400_000;
const request = (client) =>
  new Request("http://localhost/api/games", {
    method: "POST",
    headers: { [CLIENT_ADDRESS_HEADER]: client },
  });

after(() => {
  getRoomHub().resetForTests();
  closeDatabase();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("per-client rate limit", () => {
  afterEach(() => resetRateLimitsForTests());

  for (const bucket of ["games", "feedback", "room-create"]) {
    it(`returns 429 past the ${bucket} limit for one client only`, () => {
      const now = Date.now();
      const { limit, windowMs } = RATE_LIMITS[bucket];
      for (let i = 0; i < limit; i++) {
        assert.equal(rateLimitResponse(request("203.0.113.7"), bucket, now), null);
      }
      const limited = rateLimitResponse(request("203.0.113.7"), bucket, now);
      assert.equal(limited?.status, 429);
      assert.ok(Number(limited.headers.get("Retry-After")) > 0);
      assert.equal(rateLimitResponse(request("203.0.113.8"), bucket, now), null);
      assert.equal(
        rateLimitResponse(request("203.0.113.7"), bucket, now + windowMs),
        null,
      );
    });
  }

  it("limits requests without a stamped address as one shared client", () => {
    const anonymous = new Request("http://localhost/api/feedback", { method: "POST" });
    for (let i = 0; i < RATE_LIMITS.feedback.limit; i++) {
      assert.equal(rateLimitResponse(anonymous, "feedback"), null);
    }
    assert.equal(rateLimitResponse(anonymous, "feedback")?.status, 429);
  });
});

describe("client address resolution", () => {
  const req = (remoteAddress, headers = {}) => ({ socket: { remoteAddress }, headers });

  it("uses the socket address and ignores forwarded headers by default", () => {
    const spoofed = req("198.51.100.4", {
      "x-forwarded-for": "1.2.3.4",
      "true-client-ip": "5.6.7.8",
    });
    assert.equal(resolveClientAddress(spoofed, {}), "198.51.100.4");
  });

  it("on Render uses the proxy-appended X-Forwarded-For entry, not spoofed ones", () => {
    const viaRender = req("10.0.0.1", {
      "x-forwarded-for": "1.2.3.4, 9.9.9.9, 198.51.100.4",
    });
    assert.equal(resolveClientAddress(viaRender, { RENDER: "true" }), "198.51.100.4");
    assert.equal(resolveClientAddress(req("10.0.0.1"), { RENDER: "true" }), "10.0.0.1");
  });

  it("groups IPv6 clients by /64 and unwraps IPv4-mapped addresses", () => {
    assert.equal(normalizeAddress("2001:db8:1:2::1"), "2001:db8:1:2::/64");
    assert.equal(normalizeAddress("2001:db8:1:2:ffff::9"), "2001:db8:1:2::/64");
    assert.equal(normalizeAddress("::ffff:203.0.113.7"), "203.0.113.7");
    assert.equal(normalizeAddress("not-an-ip"), "unknown");
  });

  it("overwrites a client-supplied address header", () => {
    const incoming = req("198.51.100.4", { [CLIENT_ADDRESS_HEADER]: "1.1.1.1" });
    stampClientAddress(incoming);
    assert.equal(incoming.headers[CLIENT_ADDRESS_HEADER], "198.51.100.4");
  });
});

describe("public record caps and TTL", () => {
  it("stops storing new feedback and move-queue rows at the cap", async () => {
    for (const prefix of ["feedback/", "move-queue/"]) {
      const original = PUBLIC_RECORD_CAPS[prefix];
      PUBLIC_RECORD_CAPS[prefix] = countLiveRecords(prefix) + 3;
      try {
        const path = (id) =>
          prefix === "feedback/"
            ? `feedback/${id}.json`
            : `move-queue/solo/${id}/1.json`;
        const written = [];
        for (let i = 0; i < 3; i++) {
          const p = path(randomUUID());
          assert.ok(await writeRecord(p, { i }));
          written.push(p);
        }
        const before = countLiveRecords(prefix);
        await assert.rejects(writeRecord(path(randomUUID()), {}), RecordCapacityError);
        assert.equal(countLiveRecords(prefix), before);
        assert.equal(await writeRecord(written[0], { retry: true }), null);
      } finally {
        PUBLIC_RECORD_CAPS[prefix] = original;
      }
    }
  });

  it("expires feedback and move-queue rows so the sweeper prunes them", async () => {
    const feedback = `feedback/${randomUUID()}.json`;
    const queued = `move-queue/friend/${randomUUID()}/3.json`;
    const start = Date.now();
    await writeRecord(feedback, { ok: true });
    await writeRecord(queued, { ok: true });
    assert.ok(await readRecord(feedback));
    assert.ok((await queuedPaths(100_000)).includes(queued));

    const later = start + (PUBLIC_RECORD_TTL_DAYS + 1) * DAY_MS;
    assert.ok(pruneExpiredRecords(later) >= 2);
    assert.equal(countLiveRecords("feedback/", later), 0);
    assert.equal(countLiveRecords("move-queue/", later), 0);
  });

  it("backfills a TTL on legacy rows stored without one", async () => {
    const legacy = `feedback/${randomUUID()}.json`;
    upsertRecordSync(legacy, { legacy: true }, null);
    closeDatabase();
    assert.ok(await readRecord(legacy));
    pruneExpiredRecords(Date.now() + (PUBLIC_RECORD_TTL_DAYS + 1) * DAY_MS);
    assert.equal(await readRecord(legacy), null);
  });
});

describe("active room cap", () => {
  it("stops active rooms from growing past the cap", () => {
    const hub = getRoomHub();
    hub.maxActiveRooms = 5;
    for (let i = 0; hub.hasRoomCapacity(); i++) {
      assert.ok(i < 5);
      hub.saveRoom({
        code: `CAP${String(i).padStart(3, "A")}`,
        host: hashPlayerToken(randomUUID()),
        guest: null,
        version: 0,
        expires: Date.now() + ROOM_LIFETIME_MS,
        state: { match: 1, again: [], game: {} },
      });
    }
    assert.equal(hub.activeStats().activeRooms, 5);
    assert.equal(hub.hasRoomCapacity(), false);

    // Rooms persisted in SQLite still count after a restart clears memory.
    hub.resetForTests();
    hub.maxActiveRooms = 5;
    assert.equal(hub.hasRoomCapacity(), false);
    assert.equal(hub.hasRoomCapacity(Date.now() + ROOM_LIFETIME_MS + 1), true);
  });
});
