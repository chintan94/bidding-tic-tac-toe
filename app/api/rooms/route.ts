import { logProgress } from "@/lib/game-log";
import { rateLimitResponse } from "@/lib/rate-limit.mjs";
import {
  getRoomHub,
  hashPlayerToken,
  ROOM_LIFETIME_MS,
  type RoomMatch,
  type StoredRoom,
} from "@/lib/room-hub.mjs";
import {
  bid,
  chipPool,
  DEFAULT_STACK,
  MAX_STACK,
  validStack,
  move,
  newGame,
  randomSide,
  type Side,
} from "@/lib/game";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const roomsFull = () =>
  json({ error: "All tables are busy right now. Please try again later." }, 503);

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
  if (!token || !/^[a-f\d-]{36}$/i.test(token)) {
    return json(
      { error: "Open the room from this browser to take your seat." },
      403,
    );
  }
  const player = hashPlayerToken(token);
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!body || typeof body !== "object") {
    return json({ error: "Invalid room request." }, 400);
  }

  const hub = getRoomHub();
  hub.setArchiveFlusher(async (pendingRoom) => {
    if (pendingRoom.state.needsLog && pendingRoom.state.id) {
      await logProgress("friend", pendingRoom.state.id, pendingRoom.state.game);
    }
  });
  const { action, code } = body;

  if (action === "create") {
    const limited = rateLimitResponse(request, "room-create");
    if (limited) return limited;
    if (!hub.hasRoomCapacity()) return roomsFull();
    const stack =
      body.startingChips === undefined ? DEFAULT_STACK : body.startingChips;
    if (!validStack(stack)) {
      return json(
        {
          error: `Choose a whole number from 1 to ${MAX_STACK} for the starting chips.`,
        },
        400,
      );
    }
    const state: RoomMatch = {
      game: newGame(randomSide(), stack),
      match: 1,
      again: [],
    };
    for (let i = 0; i < 6; i++) {
      const generated = Array.from(
        crypto.getRandomValues(new Uint8Array(6)),
        (n) => alphabet[n % alphabet.length],
      ).join("");
      const created = await hub.withRoomLock(generated, () => {
        if (hub.getRoom(generated)) return null;
        if (!hub.hasRoomCapacity()) return "full";
        const room: StoredRoom = {
          code: generated,
          host: player,
          guest: null,
          version: 0,
          state,
          expires: Date.now() + ROOM_LIFETIME_MS,
        };
        hub.saveRoom(room);
        return room;
      });
      if (created === "full") return roomsFull();
      if (created) return json(hub.snapshotFor(created, "X"));
    }
    return json({ error: "Please try creating a room again." }, 503);
  }

  if (typeof code !== "string" || !/^[A-Z2-9]{6}$/.test(code)) {
    return json({ error: "Enter a six-character room code." }, 400);
  }

  return hub.withRoomLock(code, async () => {
    const existing = hub.getRoom(code);
    if (!existing) {
      return json(
        { error: "This room has expired or the code is incorrect." },
        404,
      );
    }
    const room = structuredClone(existing);

    const state = room.state;
    let side: Side | null =
      room.host === player ? "X" : room.guest === player ? "O" : null;

    if (action === "join" && !side && !room.guest) {
      room.guest = player;
      side = "O";
    } else {
      if (!side) {
        return json(
          {
            error: room.guest
              ? "Both seats in this room are taken."
              : "Join the room to play.",
          },
          403,
        );
      }
      if (state.needsLog && state.id) {
        try {
          await logProgress("friend", state.id, state.game);
          delete state.needsLog;
          hub.saveRoom(room);
        } catch {
          console.error("Room move archive retry pending");
        }
      }
      if (action === "sync" || action === "join") {
        return json(hub.snapshotFor(room, side));
      }
      if (!room.guest || body.match !== state.match) {
        return json({ error: "The table has changed. Try again." }, 409);
      }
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
        if (body.placed !== g.board.filter(Boolean).length) {
          return json({ error: "A new auction has started." }, 409);
        }
        try {
          if (action === "bid" && typeof body.amount === "number") {
            bid(g, side, body.amount);
          } else if (action === "move" && typeof body.cell === "number") {
            move(g, side, body.cell);
          } else {
            return json({ error: "Unknown table action." }, 400);
          }
          state.id ??= crypto.randomUUID();
          state.needsLog = true;
        } catch (error) {
          return json({ error: (error as Error).message }, 409);
        }
      }
    }

    room.version++;
    room.expires = Date.now() + ROOM_LIFETIME_MS;
    hub.saveRoom(room);

    if (state.needsLog && state.id) {
      try {
        await logProgress("friend", state.id, state.game);
        delete state.needsLog;
        hub.saveRoom(room);
      } catch {
        console.error("Room move archive pending");
      }
    }

    hub.broadcastRoom(room);
    return json(hub.snapshotFor(room, side));
  });
}
