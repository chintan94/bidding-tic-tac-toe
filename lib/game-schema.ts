import { z } from "zod";
import { MAX_STACK } from "./game";

const side = z.enum(["X", "O"]);
const chips = z
  .number()
  .int()
  .min(0)
  .max(MAX_STACK * 2);
const round = z.object({
  bids: z.object({ X: chips, O: chips }),
  winner: side,
  cell: z.number().int().min(0).max(8),
});
export const completedSolo = z.object({
  id: z.string().uuid(),
  stack: z.number().int().min(1).max(MAX_STACK),
  token: side,
  rounds: z.array(round).min(3).max(9),
});

export const soloProgress = completedSolo.extend({
  rounds: z.array(round.extend({ cell: round.shape.cell.nullable() })).min(1).max(9),
});
