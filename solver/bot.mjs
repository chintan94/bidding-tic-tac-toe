// Exact finite-game solution for sealed, integer Richman auctions.
export const TOTAL_CHIPS = 20;
const STATE_COUNT = (TOTAL_CHIPS + 1) * 2;
const POWERS = Array.from({ length: 9 }, (_, i) => 3 ** i);
const BOARD_COUNT = 3 ** 9;
const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];
// Also sets the final tie-break between otherwise equivalent moves.
const CELL_ORDER = [4, 0, 2, 6, 8, 1, 3, 5, 7];
const CELL_WEIGHTS = Array.from({ length: 8 }, (_, symmetry) =>
  POWERS.map((_, i) => {
    let x = i % 3;
    let y = Math.floor(i / 3);
    if (symmetry >= 4) x = 2 - x;
    for (let r = 0; r < symmetry % 4; r++) [x, y] = [2 - y, x];
    return POWERS[3 * y + x];
  }),
);

function encode(board) {
  if (board.length !== 9) throw new Error("A board needs nine cells");
  let code = 0;
  for (let i = 0; i < 9; i++) {
    const mark = board[i];
    if (mark === "X") code += POWERS[i];
    else if (mark === "O") code += 2 * POWERS[i];
    else if (mark !== null) throw new Error("Use X, O or null for each cell");
  }
  return code;
}

// Index by X's chips and the tie holder. O owns all remaining chips.
function stateIndex(xChips, oPriority) {
  return 2 * xChips + oPriority;
}

function playerState(side, chips, priority) {
  if (![side, priority].every((mark) => mark === "X" || mark === "O")) {
    throw new Error("Use X or O for the player and tie holder");
  }
  if (!Number.isInteger(chips) || chips < 0 || chips > TOTAL_CHIPS) {
    throw new Error("The balance must be a legal whole number of chips");
  }
  return stateIndex(
    side === "X" ? chips : TOTAL_CHIPS - chips,
    Number(priority === "O"),
  );
}

function auction(position, xChips, oPriority, columnHigh, columnSum) {
  const oChips = TOTAL_CHIPS - xChips;
  let guaranteedX = -2;
  let bestRowSum = -Infinity;
  let xBid = 0;
  columnHigh.fill(-2);
  columnSum.fill(0);
  for (let i = 0; i <= xChips; i++) {
    let rowLow = 2;
    let rowSum = 0;
    const xWins = position.afterX[stateIndex(xChips - i, oPriority)];
    for (let j = 0; j <= oChips; j++) {
      let payoff;
      if (i === j) {
        payoff = oPriority
          ? position.afterO[stateIndex(xChips + j, 0)]
          : position.afterX[stateIndex(xChips - i, 1)];
      } else if (i > j) {
        payoff = xWins;
      } else {
        payoff = position.afterO[stateIndex(xChips + j, oPriority)];
      }
      rowLow = Math.min(rowLow, payoff);
      rowSum += payoff;
      columnHigh[j] = Math.max(columnHigh[j], payoff);
      columnSum[j] += payoff;
    }
    if (
      rowLow > guaranteedX ||
      (rowLow === guaranteedX && rowSum > bestRowSum)
    ) {
      guaranteedX = rowLow;
      bestRowSum = rowSum;
      xBid = i;
    }
  }
  let guaranteedO = 2;
  let bestColumnSum = Infinity;
  let oBid = 0;
  for (let j = 0; j <= oChips; j++) {
    if (
      columnHigh[j] < guaranteedO ||
      (columnHigh[j] === guaranteedO && columnSum[j] < bestColumnSum)
    ) {
      guaranteedO = columnHigh[j];
      bestColumnSum = columnSum[j];
      oBid = j;
    }
  }
  // A pure saddle certifies optimality even against mixed strategies.
  // Fail loud if a rule change creates a matrix that needs a mixed solution.
  if (guaranteedX !== guaranteedO)
    throw new Error("Auction needs a mixed strategy");
  const state = stateIndex(xChips, oPriority);
  position.value[state] = guaranteedX;
  position.xBid[state] = xBid;
  position.oBid[state] = oBid;
}

function buildTable() {
  const canonical = new Uint16Array(BOARD_COUNT);
  const table = new Array(BOARD_COUNT);
  const columnHigh = new Int8Array(TOTAL_CHIPS + 1);
  const columnSum = new Int8Array(TOTAL_CHIPS + 1);
  // Adding a mark increases the base-three code, but canonicalization can
  // change that order. Bucket by empty cells so every child is solved first.
  const buckets = Array.from({ length: 10 }, () => []);
  for (let code = 0; code < BOARD_COUNT; code++) {
    const cells = POWERS.map((p) => Math.floor(code / p) % 3);
    canonical[code] = Math.min(
      ...CELL_WEIGHTS.map((weights) =>
        weights.reduce((sum, weight, cell) => sum + cells[cell] * weight, 0),
      ),
    );
    if (canonical[code] !== code) continue;
    const empty = CELL_ORDER.filter((i) => cells[i] === 0);
    const win = LINES.find(
      ([i, j, k]) => cells[i] && cells[i] === cells[j] && cells[j] === cells[k],
    );
    const value = new Int8Array(STATE_COUNT);
    if (win || !empty.length) {
      const result = win ? (cells[win[0]] === 1 ? 1 : -1) : 0;
      value.fill(result);
      table[code] = { value, terminal: true };
    } else {
      buckets[empty.length].push({ code, empty, value });
    }
  }
  for (const bucket of buckets) {
    for (const { code, empty, value } of bucket) {
      const position = {
        value,
        terminal: false,
        xBid: new Uint8Array(STATE_COUNT),
        oBid: new Uint8Array(STATE_COUNT),
        afterX: new Int8Array(STATE_COUNT).fill(-2),
        afterO: new Int8Array(STATE_COUNT).fill(2),
      };
      for (const i of empty) {
        const xChild = table[canonical[code + POWERS[i]]].value;
        const oChild = table[canonical[code + 2 * POWERS[i]]].value;
        for (let s = 0; s < STATE_COUNT; s++) {
          position.afterX[s] = Math.max(position.afterX[s], xChild[s]);
          position.afterO[s] = Math.min(position.afterO[s], oChild[s]);
        }
      }
      for (let chips = 0; chips <= TOTAL_CHIPS; chips++) {
        for (let priority = 0; priority <= 1; priority++) {
          auction(position, chips, priority, columnHigh, columnSum);
        }
      }
      table[code] = position;
    }
  }
  return { canonical, table };
}

let solution;
function positionAt(code) {
  solution ??= buildTable();
  return solution.table[solution.canonical[code]];
}

// Minimax utility from side's perspective, before bids are submitted.
export function positionValue(board, side, chips, priority) {
  const state = playerState(side, chips, priority);
  const value = positionAt(encode(board)).value[state];
  return side === "X" ? value : value === 0 ? 0 : -value;
}

export function chooseBid(board, side, chips, priority) {
  const state = playerState(side, chips, priority);
  const position = positionAt(encode(board));
  if (position.terminal) throw new Error("The game has ended");
  return (side === "X" ? position.xBid : position.oBid)[state];
}

// Balance and tie holder are the ones AFTER settling the current auction.
export function chooseMove(board, side, chips, priority) {
  const state = playerState(side, chips, priority);
  const code = encode(board);
  if (positionAt(code).terminal) throw new Error("The game has ended");
  const digit = side === "X" ? 1 : 2;
  const sign = side === "X" ? 1 : -1;
  let bestCell = -1;
  let bestValue = -2;
  let bestFlexibility = -Infinity;
  for (const i of CELL_ORDER) {
    if (board[i] !== null) continue;
    const child = positionAt(code + digit * POWERS[i]);
    const value = child.value[state] * sign;
    if (child.terminal && value === 1) return i;
    // Among equally safe squares, prefer the board with better outcomes
    // across balance splits under the current tie holder.
    let flexibility = 0;
    for (let s = state % 2; s < STATE_COUNT; s += 2)
      flexibility += child.value[s] * sign;
    if (
      value > bestValue ||
      (value === bestValue && flexibility > bestFlexibility)
    ) {
      bestCell = i;
      bestValue = value;
      bestFlexibility = flexibility;
    }
  }
  return bestCell;
}
