import { env } from "cloudflare:workers";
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

type Match = { game: Game; match: number; again: Side[] };
type Room = {
  code: string;
  host: string;
  guest: string | null;
  version: number;
  game: string;
};
const lifetime = 24 * 60 * 60 * 1000;
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
function snapshot(room: Room, side: Side, state: Match) {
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
  if (!env.DB) return json({ error: "Room service is unavailable." }, 503);
  const token = request.headers.get("Authorization")?.replace(/^Bearer /, "");
  if (!token || !/^[a-f\d-]{36}$/i.test(token))
    return json(
      { error: "Open the room from this browser to take your seat." },
      403,
    );
  const player = await tokenHash(token);
  const db = env.DB;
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
    await db
      .prepare("DELETE FROM rooms WHERE expires < ?")
      .bind(Date.now())
      .run();
    const state: Match = {
      game: newGame(randomSide(), stack),
      match: 1,
      again: [],
    };
    const game = JSON.stringify(state);
    for (let i = 0; i < 4; i++) {
      const code = Array.from(
        crypto.getRandomValues(new Uint8Array(6)),
        (n) => alphabet[n % alphabet.length],
      ).join("");
      const saved = await db
        .prepare(
          "INSERT OR IGNORE INTO rooms(code,host,game,expires) VALUES(?,?,?,?)",
        )
        .bind(code, player, game, Date.now() + lifetime)
        .run();
      if (saved.meta.changes)
        return snapshot(
          { code, host: player, guest: null, version: 0, game },
          "X",
          state,
        );
    }
    return json({ error: "Please try creating a room again." }, 503);
  }
  if (typeof code !== "string" || !/^[A-Z2-9]{6}$/.test(code))
    return json({ error: "Enter a six-character room code." }, 400);
  for (let attempt = 0; attempt < 6; attempt++) {
    const room = await db
      .prepare("SELECT * FROM rooms WHERE code=? AND expires>?")
      .bind(code, Date.now())
      .first<Room>();
    if (!room)
      return json(
        { error: "This room has expired or the code is incorrect." },
        404,
      );
    const state: Match = JSON.parse(room.game);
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
      if (action === "sync" || action === "join")
        return snapshot(room, side, state);
      if (!room.guest || body.match !== state.match)
        return json({ error: "The table has changed. Try again." }, 409);
      const g = state.game;
      if (action === "again" && g.result) {
        if (!state.again.includes(side)) state.again.push(side);
        if (state.again.length === 2) {
          state.game = newGame(randomSide(), chipPool(g) / 2);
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
        } catch (error) {
          return json({ error: (error as Error).message }, 409);
        }
      }
    }
    const saved = await db
      .prepare(
        "UPDATE rooms SET guest=?, game=?, expires=?, version=version+1 WHERE code=? AND version=?",
      )
      .bind(
        room.guest,
        JSON.stringify(state),
        Date.now() + lifetime,
        code,
        room.version,
      )
      .run();
    if (saved.meta.changes)
      return snapshot({ ...room, version: room.version + 1 }, side, state);
  }
  return json({ error: "The table is busy. Please try again." }, 409);
}
