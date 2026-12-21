import type { Game, Side, View } from "./game";

export const ROOM_LIFETIME_MS: number;
export const MAX_ACTIVE_ROOMS: number;

export type RoomMatch = {
  game: Game;
  match: number;
  again: Side[];
  id?: string;
  needsLog?: boolean;
};

export type StoredRoom = {
  code: string;
  host: string;
  guest: string | null;
  version: number;
  state: RoomMatch;
  expires: number;
};

export type RoomSnapshot = {
  code: string;
  joined: boolean;
  version: number;
  side: Side;
  game: View;
  match: number;
  again: Side[];
  opponentConnected: boolean;
};

export type RoomClient = {
  id: string;
  playerHash: string;
  side: Side;
  send: (msg: unknown) => void;
  close: (code?: number, reason?: string) => void;
};

export interface RoomHub {
  maxActiveRooms: number;
  withRoomLock<T>(code: string, fn: () => Promise<T> | T): Promise<T>;
  getRoom(code: string, now?: number): StoredRoom | null;
  saveRoom(room: StoredRoom): void;
  hasRoomCapacity(now?: number): boolean;
  isSideConnected(code: string, side: Side): boolean;
  snapshotFor(room: StoredRoom, side: Side): RoomSnapshot;
  subscribe(code: string, client: RoomClient): () => void;
  broadcastPresence(code: string): void;
  broadcastRoom(room: StoredRoom): void;
  evictRoom(code: string, reason?: string): void;
  setArchiveFlusher(fn: (room: StoredRoom) => Promise<void> | void): void;
  flushPendingArchive(code: string): Promise<boolean>;
  sweepExpired(now?: number): { evicted: number; dbPruned: number };
  activeStats(): { activeRooms: number; activeConnections: number };
  resetForTests(): void;
}

export function hashPlayerToken(token: string): string;
export function projectGameView(game: Game): View;
export function roomSnapshot(
  room: StoredRoom,
  side: Side,
  opponentConnected?: boolean,
): RoomSnapshot;
export function getRoomHub(): RoomHub;
