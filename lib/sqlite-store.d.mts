export function getDatabasePath(): string;
export function readRecordSync(
  path: string,
): { value: unknown; tag: string } | null;
export function readRecord(
  path: string,
): Promise<{ value: unknown; tag: string } | null>;
export function writeRecord(
  path: string,
  value: unknown,
  tag?: string,
  ttlDays?: number,
): Promise<string | null>;
export function upsertRecordSync(
  path: string,
  value: unknown,
  expiresMs?: number | null,
): string;
export function deleteRecordSync(path: string): void;
export function pruneExpiredRecords(now?: number): number;
export function queuedPaths(limit: number): Promise<string[]>;
export function acknowledgePaths(paths: string[]): Promise<void>;
export function checkpointDatabase(): void;
export function closeDatabase(): void;
