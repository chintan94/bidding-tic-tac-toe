// Trigger both complementary certificate checks on every reachable board.
import { solverFor } from "./bot.mjs";
import { MAX_STACK } from "../lib/game.ts";
const empty = Array(9).fill(null);
for (let stack = 1; stack <= MAX_STACK; stack++) {
  const solver = solverFor(2 * stack);
  for (const side of ["X", "O"]) solver.chooseBid(empty, side, stack, "X");
}
console.log(
  `Verified complementary win and non-loss thresholds for every starting stack from 1 to ${MAX_STACK}.`,
);
