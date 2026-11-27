// Exact finite-game solution for sealed, integer Richman auctions.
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

// Rotations and reflections have the same winning and drawing thresholds.
const canonical = new Uint16Array(BOARD_COUNT);
const boards = new Array(BOARD_COUNT);
for (let code = 0; code < BOARD_COUNT; code++) {
  const cells = POWERS.map((weight) => Math.floor(code / weight) % 3);
  canonical[code] = Math.min(
    ...CELL_WEIGHTS.map((weights) =>
      weights.reduce((sum, weight, index) => sum + cells[index] * weight, 0),
    ),
  );
  if (canonical[code] !== code) continue;
  const line = LINES.find(
    ([a, b, c]) => cells[a] && cells[a] === cells[b] && cells[a] === cells[c],
  );
  const empty = CELL_ORDER.filter((index) => !cells[index]);
  const result = line ? cells[line[0]] : empty.length ? null : 0;
  boards[code] = { result, empty };
}

// Balances that achieve a target form an upper interval: extra chips preserve
// the same bid and shrink the set of possible opposing bids.
function canForce(chips, total, token, won, lost) {
  const opponent = total - chips;
  // For a lower opposing bid we pay our bid. Bidding zero skips this case.
  const high = Math.min(chips, Math.max(0, chips - won[token]));
  // For a higher opposing bid the smallest payment we could receive is bid+1.
  // Matching the opponent's entire balance eliminates that case.
  const low = Math.max(0, Math.min(opponent, lost[token] - chips - 1));
  if (low > high) return false;
  if (high > opponent) return true;
  // A tie is possible throughout the remaining interval and passes the token.
  return token ? low <= chips - won[0] : high >= lost[1] - chips;
}

function threshold(total, token, won, lost) {
  let low = 0,
    high = total + 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (canForce(mid, total, token, won, lost)) high = mid;
    else low = mid + 1;
  }
  return low;
}

// Count responses meeting one target in O(1). Strictly lower bids all lead
// to the same position. Strictly higher bids give us progressively more chips.
function responses(bid, chips, opponent, token, { won, lost }) {
  const lower = chips - bid >= won[token] ? Math.min(bid, opponent + 1) : 0;
  const tie =
    bid <= opponent && (token ? chips - bid >= won[0] : chips + bid >= lost[1]);
  const firstHigher = Math.max(bid + 1, lost[token] - chips);
  return lower + Number(tie) + Math.max(0, opponent - firstHigher + 1);
}

let lastSolver;
export function solverFor(total) {
  if (!Number.isSafeInteger(total) || total < 1)
    throw Error("Invalid chip pool");
  if (lastSolver?.total === total) return lastSolver;
  const cache = new Map();
  // digit is the player whose guarantee is measured. Every threshold pair is
  // indexed by whether that player holds the token (0=no, 1=yes).
  function targets(rawCode, digit, winOnly) {
    const code = canonical[rawCode];
    const key = (code * 2 + digit - 1) * 2 + Number(winOnly);
    if (cache.has(key)) return cache.get(key);
    const { result, empty } = boards[code];
    let entry;
    if (result !== null) {
      const required =
        result === digit || (!winOnly && result === 0) ? 0 : total + 1;
      entry = { need: [required, required] };
    } else {
      const won = [total + 1, total + 1];
      const lost = [0, 0];
      for (const index of empty) {
        const mine = targets(code + digit * POWERS[index], digit, winOnly).need;
        const theirs = targets(
          code + (3 - digit) * POWERS[index],
          digit,
          winOnly,
        ).need;
        for (let t = 0; t < 2; t++) {
          won[t] = Math.min(won[t], mine[t]);
          lost[t] = Math.max(lost[t], theirs[t]);
        }
      }
      entry = {
        won,
        lost,
        need: [threshold(total, 0, won, lost), threshold(total, 1, won, lost)],
      };
    }
    // When both perspectives are available, their guarantees must exactly
    // partition all balances: my forced win versus their forced non-loss.
    const mirror = cache.get(
      (code * 2 + (3 - digit) - 1) * 2 + Number(!winOnly),
    );
    if (
      mirror &&
      entry.need.some((n, t) => n + mirror.need[1 - t] !== total + 1)
    )
      throw Error("Pure bidding bounds disagree");
    cache.set(key, entry);
    return entry;
  }
  function parameters(side, chips, priority) {
    if (
      ![side, priority].every((s) => s === "X" || s === "O") ||
      !Number.isInteger(chips) ||
      chips < 0 ||
      chips > total
    )
      throw Error("Invalid player state");
    return { digit: side === "X" ? 1 : 2, token: Number(side === priority) };
  }
  function value(code, digit, chips, token) {
    return chips >= targets(code, digit, true).need[token]
      ? 1
      : chips >= targets(code, digit, false).need[token]
        ? 0
        : -1;
  }
  function positionValue(board, side, chips, priority) {
    const { digit, token } = parameters(side, chips, priority);
    return value(encode(board), digit, chips, token);
  }
  function chooseBid(board, side, chips, priority) {
    const { digit, token } = parameters(side, chips, priority);
    const code = encode(board),
      position = boards[canonical[code]];
    if (position.result !== null) throw Error("The game has ended");
    const opponent = total - chips;
    const winningSquare = CELL_ORDER.some(
      (i) =>
        board[i] === null &&
        boards[canonical[code + digit * POWERS[i]]].result === digit,
    );
    const clinch = opponent + (token ? 0 : 1);
    if (winningSquare && chips >= clinch) return clinch;
    const win = targets(code, digit, true),
      safe = targets(code, digit, false);
    let best = 0,
      bestGuarantee = -2,
      bestFinishes = -1,
      bestSum = -1;
    for (let bid = 0; bid <= chips; bid++) {
      const wins = responses(bid, chips, opponent, token, win);
      const nonlosses = responses(bid, chips, opponent, token, safe);
      const guarantee =
        wins === opponent + 1 ? 1 : nonlosses === opponent + 1 ? 0 : -1;
      const finishes = winningSquare ? Math.min(opponent + 1, bid + token) : 0;
      const sum = wins + nonlosses;
      if (
        guarantee > bestGuarantee ||
        (guarantee === bestGuarantee &&
          (finishes > bestFinishes ||
            (finishes === bestFinishes && sum > bestSum)))
      ) {
        best = bid;
        bestGuarantee = guarantee;
        bestFinishes = finishes;
        bestSum = sum;
      }
    }
    return best;
  }
  function chooseMove(board, side, chips, priority) {
    const { digit, token } = parameters(side, chips, priority);
    const code = encode(board);
    if (boards[canonical[code]].result !== null)
      throw Error("The game has ended");
    let best = -1,
      bestValue = -2,
      bestCost = Infinity;
    for (const i of CELL_ORDER) {
      if (board[i] !== null) continue;
      const child = code + digit * POWERS[i];
      if (boards[canonical[child]].result === digit) return i;
      const score = value(child, digit, chips, token);
      const cost =
        targets(child, digit, true).need[token] +
        targets(child, digit, false).need[token];
      if (score > bestValue || (score === bestValue && cost < bestCost)) {
        best = i;
        bestValue = score;
        bestCost = cost;
      }
    }
    return best;
  }
  lastSolver = { total, positionValue, chooseBid, chooseMove };
  return lastSolver;
}
