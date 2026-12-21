import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const globalState = globalThis;
const STORE_KEY = "__bidLineSqliteStore";
const DAY_MS = 86_400_000;

// Anonymous public writes expire and are capped so they cannot fill the disk.
export const PUBLIC_RECORD_TTL_DAYS = 30;
export const PUBLIC_RECORD_CAPS = {
  "move-queue/": 50_000,
  "feedback/": 10_000,
};

export class RecordCapacityError extends Error {
  constructor(prefix) {
    super(`Record capacity reached for ${prefix}`);
    this.name = "RecordCapacityError";
  }
}

function resolveDbPath() {
  if (process.env.BID_LINE_DB_PATH) return process.env.BID_LINE_DB_PATH;
  const dataDir = process.env.DATA_DIR || ".data";
  return join(dataDir, "game.sqlite");
}

function getStore() {
  const targetPath = resolveDbPath();
  const existing = globalState[STORE_KEY];
  if (existing && existing.path === targetPath && existing.open) {
    return existing.db;
  }
  if (existing && existing.open) {
    try {
      existing.db.close();
    } catch {
      // Ignore close error when switching database paths in tests.
    }
  }
  mkdirSync(dirname(targetPath), { recursive: true });
  const db = new DatabaseSync(targetPath);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS records (
      path TEXT PRIMARY KEY,
      body TEXT NOT NULL,
      tag TEXT NOT NULL,
      expires INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_records_expires
      ON records(expires)
      WHERE expires IS NOT NULL;
  `);
  // Backfill a TTL on public rows written before they expired automatically.
  db.prepare(
    `UPDATE records SET expires = ?
     WHERE expires IS NULL AND (path GLOB 'move-queue/*' OR path GLOB 'feedback/*')`,
  ).run(Date.now() + PUBLIC_RECORD_TTL_DAYS * DAY_MS);
  globalState[STORE_KEY] = { path: targetPath, db, open: true };
  return db;
}

export function getDatabasePath() {
  return resolveDbPath();
}

export function readRecordSync(path) {
  const db = getStore();
  const row = db
    .prepare("SELECT body, tag, expires FROM records WHERE path = ?")
    .get(path);
  if (!row) return null;
  if (row.expires !== null && Number(row.expires) <= Date.now()) {
    db.prepare("DELETE FROM records WHERE path = ?").run(path);
    return null;
  }
  return {
    value: JSON.parse(String(row.body)),
    tag: String(row.tag),
  };
}

export async function readRecord(path) {
  return readRecordSync(path);
}

function globPrefix(prefix) {
  return `${prefix.replace(/[*?[\]]/g, "[$&]")}*`;
}

export function countLiveRecords(prefix, now = Date.now()) {
  const row = getStore()
    .prepare(
      "SELECT COUNT(*) AS total FROM records WHERE path GLOB ? AND (expires IS NULL OR expires > ?)",
    )
    .get(globPrefix(prefix), now);
  return Number(row.total);
}

function capFor(path) {
  for (const [prefix, max] of Object.entries(PUBLIC_RECORD_CAPS)) {
    if (path.startsWith(prefix)) return { prefix, max };
  }
  return null;
}

// Create once, or replace only the exact version the caller read.
// Paths under PUBLIC_RECORD_CAPS prefixes always get a TTL and throw
// RecordCapacityError when creating a new row past the cap.
export async function writeRecord(path, value, tag, ttlDays) {
  const db = getStore();
  const body = JSON.stringify(value);
  const nextTag = randomUUID();
  const cap = capFor(path);
  const days = ttlDays ?? (cap ? PUBLIC_RECORD_TTL_DAYS : null);
  const now = Date.now();
  const expires = days ? now + days * DAY_MS : null;
  if (tag) {
    const saved = db
      .prepare(
        "UPDATE records SET body = ?, tag = ?, expires = ? WHERE path = ? AND tag = ?",
      )
      .run(body, nextTag, expires, path, tag);
    return saved.changes === 1 ? nextTag : null;
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    // Remove expired entry at this exact path before create-only insert.
    db.prepare(
      "DELETE FROM records WHERE path = ? AND expires IS NOT NULL AND expires <= ?",
    ).run(path, now);
    if (cap) {
      const exists = db
        .prepare("SELECT 1 FROM records WHERE path = ?")
        .get(path);
      if (!exists && countLiveRecords(cap.prefix, now) >= cap.max) {
        throw new RecordCapacityError(cap.prefix);
      }
    }
    const saved = db
      .prepare(
        "INSERT OR IGNORE INTO records(path, body, tag, expires) VALUES (?, ?, ?, ?)",
      )
      .run(path, body, nextTag, expires);
    db.exec("COMMIT");
    return saved.changes === 1 ? nextTag : null;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Unconditional upsert for authoritative write-through state (e.g. room manager under room lock).
export function upsertRecordSync(path, value, expiresMs = null) {
  const db = getStore();
  const body = JSON.stringify(value);
  const nextTag = randomUUID();
  db.prepare(
    `INSERT INTO records(path, body, tag, expires)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET
       body = excluded.body,
       tag = excluded.tag,
       expires = excluded.expires`,
  ).run(path, body, nextTag, expiresMs);
  return nextTag;
}

export function deleteRecordSync(path) {
  getStore().prepare("DELETE FROM records WHERE path = ?").run(path);
}

export function pruneExpiredRecords(now = Date.now()) {
  const result = getStore()
    .prepare("DELETE FROM records WHERE expires IS NOT NULL AND expires <= ?")
    .run(now);
  return Number(result.changes);
}

export async function queuedPaths(limit, now = Date.now()) {
  return getStore()
    .prepare(
      "SELECT path FROM records WHERE path GLOB 'move-queue/*' AND (expires IS NULL OR expires > ?) ORDER BY path LIMIT ?",
    )
    .all(now, limit)
    .map((row) => String(row.path));
}

export async function acknowledgePaths(paths) {
  if (!paths.length) return;
  if (
    paths.some(
      (path) =>
        !/^move-queue\/(solo|friend)\/[a-f0-9-]{36}\/\d{1,2}\.json$/.test(path),
    )
  ) {
    throw Error("Invalid archive path.");
  }
  const db = getStore();
  const remove = db.prepare("DELETE FROM records WHERE path = ?");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const path of paths) remove.run(path);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function checkpointDatabase() {
  const existing = globalState[STORE_KEY];
  if (existing && existing.open) {
    try {
      existing.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
      // Ignore checkpoint errors during shutdown.
    }
  }
}

export function closeDatabase() {
  const existing = globalState[STORE_KEY];
  if (existing && existing.open) {
    try {
      existing.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
      // Ignore checkpoint errors on close.
    }
    existing.db.close();
    existing.open = false;
    delete globalState[STORE_KEY];
  }
}
