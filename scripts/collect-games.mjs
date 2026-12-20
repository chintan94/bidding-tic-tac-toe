import { readFileSync, mkdirSync } from "node:fs";
import { sign } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

process.umask(0o077);
const directory = new URL("../.data/", import.meta.url);
mkdirSync(directory, { recursive: true });
const key = readFileSync(new URL("archive-key.pem", directory));
const endpoint =
  process.env.ARCHIVE_TEST_ENDPOINT ||
  process.env.ARCHIVE_ENDPOINT ||
  "https://bidding-tic-tac-toe.onrender.com/api/archive";
if (process.env.ARCHIVE_TEST_ENDPOINT && new URL(endpoint).hostname !== "127.0.0.1")
  throw Error("Use a loopback address for a local test.");

async function api(payload) {
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const message = timestamp + "\n" + new URL(endpoint).host + "\n" + body;
  const signature = sign(null, Buffer.from(message), key).toString("base64url");
  const response = await fetch(endpoint, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(60000),
    headers: { "X-Archive-Time": timestamp, "X-Archive-Signature": signature, "Content-Type": "application/json" },
    body,
  });
  if (!response.ok) throw Error(`Archive service returned HTTP ${response.status}.`);
  if (response.status !== 204) return response.json();
}

const filename = process.env.ARCHIVE_TEST_ENDPOINT ? "test-match-history.sqlite" : "match-history.sqlite";
const db = new DatabaseSync(fileURLToPath(new URL(filename, directory)));
db.exec(`
  PRAGMA busy_timeout=10000;
  PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS snapshots (
    mode TEXT NOT NULL, game_id TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY(mode, game_id, revision)
  );
  CREATE VIEW IF NOT EXISTS games AS
    SELECT mode, game_id, body FROM snapshots AS s
    WHERE revision = (SELECT MAX(revision) FROM snapshots
      WHERE mode = s.mode AND game_id = s.game_id);
  CREATE VIEW IF NOT EXISTS moves AS
    SELECT g.mode, g.game_id, r.key + 1 AS auction,
      json_extract(r.value, '$.bids.X') AS x_bid, json_extract(r.value, '$.bids.O') AS o_bid,
      json_extract(r.value, '$.winner') AS winner, json_extract(r.value, '$.cell') AS cell
    FROM games g, json_each(g.body, '$.rounds') r;
`);
const save = db.prepare("INSERT OR IGNORE INTO snapshots VALUES (?, ?, ?, ?)");
const count = db.prepare("SELECT COUNT(*) AS total FROM games WHERE json_extract(body, '$.result') IS NOT NULL");
let imported = 0;
let total;
try {
  for (;;) {
    const { records } = await api({ action: "read" });
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const { path, value } of records) {
        if (path !== `move-queue/${value.mode}/${value.id}/${value.revision}.json` ||
            !Array.isArray(value.rounds)) throw Error("Unexpected snapshot format.");
        imported += Number(save.run(value.mode, value.id, value.revision, JSON.stringify(value)).changes);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    total = count.get().total;
    // Only acknowledge after SQLite commits. Retrying a lost response is safe.
    await api({ action: "ack", paths: records.map(item => item.path), total });
    if (!records.length) break;
  }
  console.log(`Imported ${imported} new snapshots. Archive contains ${total} completed games.`);
} finally {
  db.close();
}
