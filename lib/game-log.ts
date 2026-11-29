import { chipPool, type Game } from "./game";
import { initialToken } from "./review";
import { readRecord, writeRecord } from "./storage";

export async function logProgress(mode: "solo" | "friend", id: string, game: Game) {
  const placed = game.board.filter(Boolean).length;
  const pending = game.bids.X !== null || game.bids.O !== null;
  const revision = placed * 3 + (game.turn ? 2 : Number(pending));
  const path = `move-queue/${mode}/${id}/${revision}.json`;
  await writeRecord(path, {
    id, mode, revision, recordedAt: new Date().toISOString(),
    stack: chipPool(game) / 2, token: initialToken(game),
    rounds: game.history, pendingBids: game.bids, result: game.result,
  });
}

const statsPath = "stats/games.json";
export async function gameCount() {
  return (await readRecord<{ total: number }>(statsPath))?.value.total ?? 0;
}

export async function publishCount(total: number) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const stored = await readRecord<{ total: number }>(statsPath);
    if ((stored?.value.total ?? 0) > total)
      throw Error("Local archive has fewer completions than the published count.");
    if (stored?.value.total === total) return;
    if (await writeRecord(statsPath, { total }, stored?.tag)) return;
  }
  throw Error("Could not update game count.");
}
