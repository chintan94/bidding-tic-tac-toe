import { soloProgress } from "@/lib/game-schema";
import { gameCount, logProgress } from "@/lib/game-log";
import { rateLimitResponse } from "@/lib/rate-limit.mjs";
import { replay } from "@/lib/review";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ total: await gameCount() }, {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=15" },
    });
  } catch {
    return Response.json({ error: "Game count unavailable." }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const expectedHost = (
    request.headers.get("x-forwarded-host") || request.headers.get("host") || ""
  )
    .split(",")[0]
    .trim();
  if (origin && URL.parse(origin)?.host !== expectedHost)
    return new Response(null, { status: 403 });
  const limited = rateLimitResponse(request, "games");
  if (limited) return limited;
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return new Response(null, { status: 415 });
  const body = await request.text();
  if (body.length > 8192) return new Response(null, { status: 413 });

  let id, game;
  try {
    const data = soloProgress.parse(JSON.parse(body));
    id = data.id;
    game = replay(data.stack, data.token, data.rounds, true);
  } catch {
    return Response.json({ error: "Invalid game history." }, { status: 400 });
  }
  try {
    await logProgress("solo", id, game);
    return new Response(null, { status: 204 });
  } catch {
    return Response.json({ error: "Game storage unavailable." }, { status: 503 });
  }
}
