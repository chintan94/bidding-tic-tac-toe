import { z } from "zod";
import { MAX_STACK } from "@/lib/game";
import { replay } from "@/lib/review";
import { writeRecord } from "@/lib/storage";

const side = z.enum(["X", "O"]);
const chips = z
  .number()
  .int()
  .min(0)
  .max(MAX_STACK * 2);
const submission = z.object({
  id: z.string().uuid(),
  topic: z.enum(["Enjoyed it", "Confusing", "Found a bug"]).nullable(),
  comment: z.string().trim().max(1000),
  auction: z.number().int().min(0).max(9),
  stack: z.number().int().min(1).max(MAX_STACK),
  token: side,
  rounds: z
    .array(
      z.object({
        bids: z.object({ X: chips, O: chips }),
        winner: side,
        cell: z.number().int().min(0).max(8),
      }),
    )
    .min(3)
    .max(9),
});
const invalid = () =>
  Response.json(
    { error: "Check your feedback and try again." },
    { status: 400 },
  );

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return invalid();
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin)
    return Response.json(
      { error: "Open the game to send feedback." },
      { status: 403 },
    );
  const text = await request.text();
  if (text.length > 8192) return invalid();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return invalid();
  }
  const parsed = submission.safeParse(body);
  if (!parsed.success) return invalid();
  const data = parsed.data;
  if ((!data.topic && !data.comment) || data.auction > data.rounds.length)
    return invalid();
  let result;
  try {
    result = replay(data.stack, data.token, data.rounds).result;
    if (!result) return invalid();
  } catch {
    return invalid();
  }
  try {
    await writeRecord(`feedback/${data.id}.json`, {
      ...data,
      result,
      submittedAt: new Date().toISOString(),
    });
    return Response.json({ saved: true });
  } catch (error) {
    console.error(
      "Feedback storage error",
      error instanceof Error ? error.name : "unknown",
    );
    return Response.json(
      { error: "Feedback could not be saved. Please try again." },
      { status: 503 },
    );
  }
}
