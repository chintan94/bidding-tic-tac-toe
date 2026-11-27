// Independent certificate checker. Run with node solver/verify.mjs.
import assert from "node:assert/strict";
import { solverFor } from "./bot.mjs";
const starting = Number(process.argv[2] || 100);
const TOTAL_CHIPS = 2 * starting;
const { chooseBid, chooseMove, positionValue } = solverFor(TOTAL_CHIPS);

const sides = ["X", "O"];
const opposite = (side) => (side === "X" ? "O" : "X");
const lines = ["012", "345", "678", "036", "147", "258", "048", "246"];
const permutations = [
  "012345678",
  "630741852",
  "876543210",
  "258147036",
  "210543876",
  "852741630",
  "678345012",
  "036147258",
];
const canonical = (board) =>
  permutations
    .map((p) => [...p].map((i) => board[i] ?? ".").join(""))
    .sort()[0];

function terminal(board) {
  for (const line of lines) {
    const [a, b, c] = [...line].map((i) => board[i]);
    if (a && a === b && b === c) return a;
  }
  return board.includes(null) ? null : "draw";
}

const seen = new Set();
const positions = [];
function visit(board) {
  const key = canonical(board);
  if (seen.has(key)) return;
  seen.add(key);
  positions.push(board);
  if (terminal(board)) return;
  for (let i = 0; i < board.length; i++) {
    if (board[i] !== null) continue;
    for (const side of sides) visit(board.with(i, side));
  }
}

visit(Array(9).fill(null));
let auctions = 0;
let placements = 0;
let maximumGap = 0;
for (const board of positions) {
  const result = terminal(board);
  if (result) {
    const want = result === "draw" ? 0 : result === "X" ? 1 : -1;
    for (let x = 0; x <= TOTAL_CHIPS; x++) {
      for (const priority of sides)
        assert.equal(positionValue(board, "X", x, priority), want);
    }
    continue;
  }

  // Certify placements and cache the chosen successor's X utility, indexed
  // by the winner, tie holder and X balance after the transfer.
  const moveValues = { X: { X: [], O: [] }, O: { X: [], O: [] } };
  const empty = Array.from({ length: 9 }, (_, i) => i).filter(
    (i) => board[i] === null,
  );
  for (const side of sides) {
    const children = empty.map((i) => board.with(i, side));
    for (let x = 0; x <= TOTAL_CHIPS; x++) {
      for (const priority of sides) {
        const cell = chooseMove(
          board,
          side,
          side === "X" ? x : TOTAL_CHIPS - x,
          priority,
        );
        assert(empty.includes(cell));
        const selected = positionValue(
          board.with(cell, side),
          "X",
          x,
          priority,
        );
        const values = children.map((child) =>
          positionValue(child, "X", x, priority),
        );
        assert.equal(
          selected,
          side === "X" ? Math.max(...values) : Math.min(...values),
        );
        moveValues[side][priority][x] = selected;
        placements++;
      }
    }
  }

  for (let x = 0; x <= TOTAL_CHIPS; x++) {
    const o = TOTAL_CHIPS - x;
    for (const priority of sides) {
      const i = chooseBid(board, "X", x, priority);
      const j = chooseBid(board, "O", o, priority);
      assert(Number.isInteger(i) && i >= 0 && i <= x);
      assert(Number.isInteger(j) && j >= 0 && j <= o);
      function payoff(a, b) {
        const winner = a === b ? priority : a > b ? "X" : "O";
        const holder = a === b ? opposite(priority) : priority;
        const after = winner === "X" ? x - a : x + b;
        return moveValues[winner][holder][after];
      }
      let guaranteedByX = 1;
      let cappedByO = -1;
      for (let b = 0; b <= o; b++)
        guaranteedByX = Math.min(guaranteedByX, payoff(i, b));
      for (let a = 0; a <= x; a++)
        cappedByO = Math.max(cappedByO, payoff(a, j));
      const claimed = positionValue(board, "X", x, priority);
      maximumGap = Math.max(maximumGap, cappedByO - guaranteedByX);
      assert.equal(guaranteedByX, claimed);
      assert.equal(cappedByO, claimed);
      assert.equal(
        positionValue(board, "O", o, priority),
        claimed === 0 ? 0 : -claimed,
      );
      auctions++;
    }
  }
}
assert.equal(auctions, 1582 * (TOTAL_CHIPS + 1) * 2);
const openings = sides.map((priority) =>
  positionValue(Array(9).fill(null), "X", starting, priority),
);
console.log(
  `Verified ${auctions} auctions and ${placements} placements with ${starting} chips each. Max saddle gap: ${maximumGap}. Opening values: ${openings}.`,
);
