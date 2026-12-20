import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const globalState = globalThis;
const STORE_KEY = "__bidLineSqliteStore";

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

// Create once, or replace only the exact version the caller read.
export async function writeRecord(path, value, tag, ttlDays) {
  const db = getStore();
  const body = JSON.stringify(value);
  const nextTag = randomUUID();
  const expires = ttlDays ? Date.now() + ttlDays * 86_400_000 : null;
  const now = Date.now();
  // Remove expired entry at this exact path before create-only insert.
  if (!tag) {
    db.prepare(
      "DELETE FROM records WHERE path = ? AND expires IS NOT NULL AND expires <= ?",
    ).run(path, now);
  }
  const saved = tag
    ? db
        .prepare(
          "UPDATE records SET body = ?, tag = ?, expires = ? WHERE path = ? AND tag = ?",
        )
        .run(body, nextTag, expires, path, tag)
    : db
        .prepare(
          "INSERT OR IGNORE INTO records(path, body, tag, expires) VALUES (?, ?, ?, ?)",
        )
        .run(path, body, nextTag, expires);
  return saved.changes === 1 ? nextTag : null;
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

export async function queuedPaths(limit) {
  return getStore()
    .prepare(
      "SELECT path FROM records WHERE path GLOB 'move-queue/*' ORDER BY path LIMIT ?",
    )
    .all(limit)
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
