import { logProgress } from "@/lib/game-log";
import { readRecord, writeRecord } from "@/lib/storage";
import {
  bid,
  chipPool,
  DEFAULT_STACK,
  MAX_STACK,
  validStack,
  move,
  newGame,
  randomSide,
  view,
  type Game,
  type Side,
} from "@/lib/game";

type Match = { game: Game; match: number; again: Side[]; id?: string; needsLog?: boolean };
type Room = {
  code: string;
  host: string;
  guest: string | null;
  version: number;
  state: Match;
  expires: number;
};
const lifetime = 24 * 60 * 60 * 1000;
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
function snapshot(room: Room, side: Side) {
  const state = room.state;
  return json({
    code: room.code,
    joined: !!room.guest,
    version: room.version,
    side,
    game: view(state.game),
    match: state.match,
    again: state.again,
  });
}
async function tokenHash(token: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
export async function POST(request: Request) {
  try {
    return await handleRoom(request);
  } catch (error) {
    console.error(
      "Room storage error",
      error instanceof Error ? error.name : "unknown",
    );
    return json(
      { error: "Room service is unavailable. Please try again." },
      503,
    );
  }
}
async function handleRoom(request: Request) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer /, "");
  if (!token || !/^[a-f\d-]{36}$/i.test(token))
    return json(
      { error: "Open the room from this browser to take your seat." },
      403,
    );
  const player = await tokenHash(token);
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!body || typeof body !== "object")
    return json({ error: "Invalid room request." }, 400);
  const { action, code } = body;
  if (action === "create") {
    const stack =
      body.startingChips === undefined ? DEFAULT_STACK : body.startingChips;
    if (!validStack(stack))
      return json(
        {
          error: `Choose a whole number from 1 to ${MAX_STACK} for the starting chips.`,
        },
        400,
      );
    const state: Match = {
      game: newGame(randomSide(), stack),
      match: 1,
      again: [],
    };
    for (let i = 0; i < 4; i++) {
      const code = Array.from(
        crypto.getRandomValues(new Uint8Array(6)),
        (n) => alphabet[n % alphabet.length],
      ).join("");
      const room = {
        code,
        host: player,
        guest: null,
        version: 0,
        state,
        expires: Date.now() + lifetime,
      };
      if (await writeRecord(`rooms/${code}.json`, room, undefined, 1))
        return snapshot(room, "X");
    }
    return json({ error: "Please try creating a room again." }, 503);
  }
  if (typeof code !== "string" || !/^[A-Z2-9]{6}$/.test(code))
    return json({ error: "Enter a six-character room code." }, 400);
  for (let attempt = 0; attempt < 6; attempt++) {
    const path = `rooms/${code}.json`;
    const stored = await readRecord<Room>(path);
    const room = stored?.value;
    if (!stored || !room || room.expires <= Date.now())
      return json(
        { error: "This room has expired or the code is incorrect." },
        404,
      );
    const state = room.state;
    let side: Side | null =
      room.host === player ? "X" : room.guest === player ? "O" : null;
    if (action === "join" && !side && !room.guest) {
      room.guest = player;
      side = "O";
    } else {
      if (!side)
        return json(
          {
            error: room.guest
              ? "Both seats in this room are taken."
              : "Join the room to play.",
          },
          403,
        );
      if (state.needsLog && state.id) {
        await logProgress("friend", state.id, state.game);
        delete state.needsLog;
        if (action === "sync" || action === "join")
          await writeRecord(path, room, stored.tag, 1);
      }
      if (action === "sync" || action === "join") return snapshot(room, side);
      if (!room.guest || body.match !== state.match)
        return json({ error: "The table has changed. Try again." }, 409);
      const g = state.game;
      if (action === "again" && g.result) {
        if (!state.again.includes(side)) state.again.push(side);
        if (state.again.length === 2) {
          state.game = newGame(randomSide(), chipPool(g) / 2);
          state.id = crypto.randomUUID();
          state.match++;
          state.again = [];
        }
      } else {
        if (body.placed !== g.board.filter(Boolean).length)
          return json({ error: "A new auction has started." }, 409);
        try {
          if (action === "bid" && typeof body.amount === "number")
            bid(g, side, body.amount);
          else if (action === "move" && typeof body.cell === "number")
            move(g, side, body.cell);
          else return json({ error: "Unknown table action." }, 400);
          state.id ??= crypto.randomUUID();
          state.needsLog = true;
        } catch (error) {
          return json({ error: (error as Error).message }, 409);
        }
      }
    }
    room.version++;
    room.expires = Date.now() + lifetime;
    const tag = await writeRecord(path, room, stored.tag, 1);
    if (tag) {
      if (state.needsLog && state.id) {
        // The room commit selects the winning action. Its pending flag also
        // lets the next sync recover a snapshot after a storage interruption.
        try {
          await logProgress("friend", state.id, state.game);
          delete state.needsLog;
          await writeRecord(path, room, tag, 1);
        } catch {
          console.error("Room move archive pending");
        }
      }
      return snapshot(room, side);
    }
  }
  return json({ error: "The table is busy. Please try again." }, 409);
}
