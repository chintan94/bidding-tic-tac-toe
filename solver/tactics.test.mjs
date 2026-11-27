// The 10-chip game reported by a player, reconstructed one auction at a time.
import assert from "node:assert/strict";
import { bid, move, newGame, chipPool } from "../lib/game.ts";
import { solverFor } from "./bot.mjs";

const game = newGame("O", 10);
for (const [x, o, cell] of [
  [4, 2, 4],
  [0, 2, 0],
  [3, 3, 1],
  [9, 5, 2],
  [0, 3, 6],
]) {
  bid(game, "X", x);
  bid(game, "O", o);
  move(game, game.turn, cell);
}
assert.deepEqual(game.chips, { X: 5, O: 15 });
assert.equal(game.priority, "X");
const solver = solverFor(chipPool(game));
const clinch = solver.chooseBid(game.board, "O", 15, "X");
assert.equal(clinch, 6);
assert.equal(solver.chooseBid(game.board, "O", 15, "O"), 5);
for (let humanBid = 0; humanBid <= 5; humanBid++) {
  const replay = structuredClone(game);
  bid(replay, "X", humanBid);
  bid(replay, "O", clinch);
  assert.equal(replay.turn, "O");
  const square = solver.chooseMove(
    replay.board,
    "O",
    replay.chips.O,
    replay.priority,
  );
  assert.equal(square, 3);
  move(replay, "O", square);
  assert.equal(replay.result, "O");
}
for (const total of [2, 20, 200, 2000]) {
  const current = solverFor(total);
  const swapped = game.board.map((s) =>
    s === "O" ? "X" : s === "X" ? "O" : null,
  );
  for (const [side, board] of [
    ["O", game.board],
    ["X", swapped],
  ]) {
    const other = side === "X" ? "O" : "X";
    assert.equal(current.chooseBid(board, side, total, other), 1);
    assert.equal(current.chooseBid(board, side, total, side), 0);
    assert.equal(current.chooseBid(board, side, total / 2, side), total / 2);
    assert.equal(current.chooseMove(board, side, 0, other), 3);
  }
}
console.log(
  "Screenshot regression passed, including all six legal human bids and both tie holders.",
);
