import {
  acknowledgePaths as sqliteAcknowledgePaths,
  checkpointDatabase as sqliteCheckpointDatabase,
  closeDatabase as sqliteCloseDatabase,
  deleteRecordSync,
  getDatabasePath,
  pruneExpiredRecords,
  queuedPaths as sqliteQueuedPaths,
  readRecord as sqliteReadRecord,
  upsertRecordSync,
  writeRecord as sqliteWriteRecord,
} from "./sqlite-store.mjs";

export {
  deleteRecordSync,
  getDatabasePath,
  pruneExpiredRecords,
  upsertRecordSync,
};

export function readRecord<T>(
  path: string,
): Promise<{ value: T; tag: string } | null> {
  return sqliteReadRecord(path) as Promise<{ value: T; tag: string } | null>;
}

export function writeRecord(
  path: string,
  value: unknown,
  tag?: string,
  ttlDays?: number,
): Promise<string | null> {
  return sqliteWriteRecord(path, value, tag, ttlDays);
}

export function queuedPaths(limit: number): Promise<string[]> {
  return sqliteQueuedPaths(limit);
}

export function acknowledgePaths(paths: string[]): Promise<void> {
  return sqliteAcknowledgePaths(paths);
}

export function checkpointDatabase(): void {
  sqliteCheckpointDatabase();
}

export function closeDatabase(): void {
  sqliteCloseDatabase();
}
