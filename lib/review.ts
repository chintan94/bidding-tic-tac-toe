import { bid, move, newGame, type Game, type Round, type Side } from "./game";

export function initialToken(game: Game) {
  return (
    game.history.find((r) => r.bids.X === r.bids.O)?.winner ?? game.priority
  );
}

export function replay(stack: number, token: Side, rounds: Round[], allowPending = false) {
  const game = newGame(token, stack);
  for (const round of rounds) {
    bid(game, "X", round.bids.X);
    bid(game, "O", round.bids.O);
    if (round.winner !== game.turn) throw Error("Invalid auction winner.");
    if (round.cell === null) {
      if (allowPending && round === rounds.at(-1)) break;
      throw Error("Incomplete auction.");
    }
    move(game, round.winner, round.cell);
  }
  return game;
}
