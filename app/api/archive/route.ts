import { verify } from "node:crypto";
import { archivePublicKey } from "@/lib/archive-public-key";
import { z } from "zod";
import { publishCount } from "@/lib/game-log";
import { acknowledgePaths, queuedPaths, readRecord } from "@/lib/storage";

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read") }),
  z.object({
    action: z.literal("ack"),
    paths: z.array(z.string().regex(/^move-queue\/(solo|friend)\/[a-f0-9-]{36}\/\d{1,2}\.json$/)).max(25),
    total: z.number().int().nonnegative().safe(),
  }),
]);

export async function POST(request: Request) {
  const timestamp = request.headers.get("x-archive-time") ?? "";
  const signature = request.headers.get("x-archive-signature") ?? "";
  if (!/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > 60000 ||
      !/^[A-Za-z0-9_-]{86}$/.test(signature))
    return new Response(null, { status: 403 });
  const body = await request.text();
  if (body.length > 8192) return new Response(null, { status: 413 });
  const message = timestamp + "\n" + request.headers.get("host") + "\n" + body;
  if (!verify(null, Buffer.from(message), archivePublicKey, Buffer.from(signature, "base64url")))
    return new Response(null, { status: 403 });
  const parsed = requestSchema.safeParse(JSON.parse(body));
  if (!parsed.success) return new Response(null, { status: 400 });
  const data = parsed.data;
  try {
    if (data.action === "ack") {
      await publishCount(data.total);
      await acknowledgePaths(data.paths);
      return new Response(null, { status: 204 });
    }
    const paths = await queuedPaths(25);
    const records = await Promise.all(paths.map(async path => {
      const record = await readRecord(path);
      return record && { path, value: record.value };
    }));
    return Response.json({ records: records.filter(Boolean) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Archive sync failed." }, { status: 503 });
  }
}
