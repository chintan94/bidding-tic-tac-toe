import { BlobPreconditionFailedError, del, get, list, put } from "@vercel/blob";
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const hosted = !!(
  process.env.VERCEL ||
  process.env.BLOB_STORE_ID ||
  process.env.BLOB_READ_WRITE_TOKEN
);
const prefix = process.env.VERCEL_ENV === "preview" ? "preview/" : "";
let local: DatabaseSync | undefined;
function localStore() {
  if (!local) {
    mkdirSync(".data", { recursive: true });
    local = new DatabaseSync(".data/game.sqlite");
    local.exec(
      "CREATE TABLE IF NOT EXISTS records (path TEXT PRIMARY KEY, body TEXT NOT NULL, tag TEXT NOT NULL, expires INTEGER)",
    );
  }
  return local;
}

export async function readRecord<T>(
  path: string,
): Promise<{ value: T; tag: string } | null> {
  if (!hosted) {
    const row = localStore()
      .prepare("SELECT body, tag FROM records WHERE path=?")
      .get(path);
    return row
      ? { value: JSON.parse(String(row.body)), tag: String(row.tag) }
      : null;
  }
  const blob = await get(prefix + path, { access: "private", useCache: false });
  if (blob?.statusCode !== 200) return null;
  return { value: await new Response(blob.stream).json(), tag: blob.blob.etag };
}

// Create once, or replace only the exact version the caller read.
export async function writeRecord(
  path: string,
  value: unknown,
  tag?: string,
  ttlDays?: number,
) {
  const body = JSON.stringify(value);
  if (!hosted) {
    const db = localStore();
    const nextTag = crypto.randomUUID();
    const expires = ttlDays ? Date.now() + ttlDays * 86_400_000 : null;
    db.prepare("DELETE FROM records WHERE expires <= ?").run(Date.now());
    const saved = tag
      ? db
          .prepare(
            "UPDATE records SET body=?, tag=?, expires=? WHERE path=? AND tag=?",
          )
          .run(body, nextTag, expires, path, tag)
      : db
          .prepare(
            "INSERT OR IGNORE INTO records(path, body, tag, expires) VALUES(?,?,?,?)",
          )
          .run(path, body, nextTag, expires);
    return saved.changes === 1 ? nextTag : null;
  }
  try {
    const blob = await put(prefix + path, body, {
      access: "private",
      contentType: "application/json",
      allowOverwrite: !!tag,
      ifMatch: tag,
      ttlDays,
    });
    return blob.etag;
  } catch (error) {
    if (error instanceof BlobPreconditionFailedError) return null;
    // Blob also rejects creates at an existing path. Confirm existence before
    // treating an ambiguous write response as a collision or a retried submit.
    if (!tag && (await readRecord(path))) return null;
    throw error;
  }
}

const queue = "move-queue/";

export async function queuedPaths(limit: number): Promise<string[]> {
  if (!hosted) {
    return localStore().prepare("SELECT path FROM records WHERE path GLOB 'move-queue/*' ORDER BY path LIMIT ?")
      .all(limit).map(row => String(row.path));
  }
  const page = await list({ prefix: prefix + queue, limit });
  return page.blobs.map(blob => blob.pathname.slice(prefix.length));
}

export async function acknowledgePaths(paths: string[]) {
  if (!paths.length) return;
  if (paths.some(path => !/^move-queue\/(solo|friend)\/[a-f0-9-]{36}\/\d{1,2}\.json$/.test(path)))
    throw Error("Invalid archive path.");
  if (hosted) {
    await del(paths.map(path => prefix + path));
  } else {
    const remove = localStore().prepare("DELETE FROM records WHERE path = ?");
    for (const path of paths) remove.run(path);
  }
}
