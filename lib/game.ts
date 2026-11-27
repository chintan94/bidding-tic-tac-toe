export const DEFAULT_STACK = 100;
export const MAX_STACK = 1000;
export function validStack(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_STACK
  );
}
export type Side = "X" | "O";
export type Score = Record<Side, number>;
export type Round = { bids: Score; winner: Side; cell: number | null };
export type Game = {
  board: (Side | null)[];
  chips: Score;
  priority: Side;
  bids: Record<Side, number | null>;
  turn: Side | null;
  result: Side | "draw" | null;
  line: number[];
  history: Round[];
};

export function opponent(side: Side): Side {
  return side === "X" ? "O" : "X";
}
export function chipPool(game: { chips: Score }) {
  return game.chips.X + game.chips.O;
}
export function newGame(priority: Side, stack = DEFAULT_STACK): Game {
  if (!validStack(stack)) throw Error("Invalid starting chips.");
  return {
    board: Array(9).fill(null),
    chips: { X: stack, O: stack },
    priority,
    bids: { X: null, O: null },
    turn: null,
    result: null,
    line: [],
    history: [],
  };
}
export function randomSide(): Side {
  return crypto.getRandomValues(new Uint8Array(1))[0] % 2 ? "X" : "O";
}
export function bid(game: Game, side: Side, amount: number) {
  if (game.turn || game.result || game.bids[side] !== null)
    throw Error("This auction is already locked.");
  if (!Number.isInteger(amount) || amount < 0 || amount > game.chips[side])
    throw Error("Choose a whole number within your balance.");
  game.bids[side] = amount;
  const { X, O } = game.bids;
  if (X === null || O === null) return;
  const winner = X === O ? game.priority : X > O ? "X" : "O";
  const price = game.bids[winner]!;
  game.chips[winner] -= price;
  game.chips[opponent(winner)] += price;
  if (X === O) game.priority = opponent(winner);
  game.history.push({ bids: { X, O }, winner, cell: null });
  game.turn = winner;
  game.bids = { X: null, O: null };
}
const lines = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];
export function move(game: Game, side: Side, cell: number) {
  if (game.turn !== side || game.result)
    throw Error("Win the auction to place your mark.");
  if (!Number.isInteger(cell) || game.board[cell] !== null)
    throw Error("Choose an empty square.");
  game.board[cell] = side;
  game.history[game.history.length - 1].cell = cell;
  game.turn = null;
  game.line =
    lines.find((line) => line.every((i) => game.board[i] === side)) ?? [];
  game.result = game.line.length
    ? side
    : game.board.every(Boolean)
      ? "draw"
      : null;
}
export type View = Omit<Game, "bids"> & { locked: Record<Side, boolean> };
export function view(game: Game): View {
  const { bids, ...publicState } = game;
  return { ...publicState, locked: { X: bids.X !== null, O: bids.O !== null } };
}
