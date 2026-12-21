import { z } from "zod";
import { completedSolo } from "@/lib/game-schema";
import { rateLimitResponse } from "@/lib/rate-limit.mjs";
import { replay } from "@/lib/review";
import { writeRecord } from "@/lib/storage";

const submission = completedSolo.extend({
  topic: z.enum(["Enjoyed it", "Confusing", "Found a bug"]).nullable(),
  comment: z.string().trim().max(1000),
  auction: z.number().int().min(0).max(9),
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
  const expectedHost = (
    request.headers.get("x-forwarded-host") || request.headers.get("host") || ""
  )
    .split(",")[0]
    .trim();
  if (origin && URL.parse(origin)?.host !== expectedHost)
    return Response.json(
      { error: "Open the game to send feedback." },
      { status: 403 },
    );
  const limited = rateLimitResponse(request, "feedback");
  if (limited) return limited;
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
