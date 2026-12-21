// Shared per-client limiter for anonymous public write endpoints.
// server.mjs stamps CLIENT_ADDRESS_HEADER on every request, overwriting any
// client-supplied value, so route handlers only ever see a trusted address.

export const CLIENT_ADDRESS_HEADER = "x-bid-line-client-address";

const WINDOW_MS = 10 * 60 * 1000;
export const RATE_LIMITS = {
  games: { limit: 300, windowMs: WINDOW_MS },
  feedback: { limit: 10, windowMs: WINDOW_MS },
  "room-create": { limit: 30, windowMs: WINDOW_MS },
};
const MAX_TRACKED_CLIENTS = 50_000;
const LIMITER_KEY = "__bidLineRateLimiter";

function expandIpv6(address) {
  const [head, tail = null] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill = tail === null ? [] : Array(8 - left.length - right.length).fill("0");
  return [...left, ...fill, ...right].map((part) => part.toLowerCase());
}

// Group IPv6 clients by /64 so rotating addresses inside one allocation
// cannot bypass the limit.
export function normalizeAddress(address) {
  let value = String(address || "").trim().replace(/^\[|\]$/g, "");
  if (!value) return "unknown";
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value);
  if (mapped) return mapped[1];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(value)) return value;
  value = value.split("%")[0];
  if (!/^[\da-f:]+$/i.test(value) || !value.includes(":")) return "unknown";
  const parts = expandIpv6(value);
  if (parts.length !== 8) return "unknown";
  return `${parts.slice(0, 4).join(":")}::/64`;
}

// Resolve the client address from the TCP socket, or, when running behind
// Render's proxy, from the X-Forwarded-For entry Render's proxy appended (the
// rightmost one). Entries to its left are client-controlled and ignored.
export function resolveClientAddress(req, env = process.env) {
  const socketAddress = req.socket?.remoteAddress;
  const trustedHops = Number(
    env.TRUSTED_PROXY_HOPS ?? (env.RENDER === "true" ? 1 : 0),
  );
  if (Number.isInteger(trustedHops) && trustedHops > 0) {
    const forwarded = String(req.headers["x-forwarded-for"] || "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    const candidate = forwarded[forwarded.length - trustedHops];
    if (candidate) return normalizeAddress(candidate);
  }
  return normalizeAddress(socketAddress);
}

function getBuckets() {
  globalThis[LIMITER_KEY] ??= new Map();
  return globalThis[LIMITER_KEY];
}

function pruneBuckets(buckets, now) {
  for (const [key, entry] of buckets) {
    if (entry.resetAt <= now) buckets.delete(key);
  }
}

/**
 * Count one request for `client` in `bucket`. Returns the number of seconds
 * to wait when the client is over its limit, or 0 when the request may proceed.
 */
export function takeRateLimit(bucket, client, now = Date.now()) {
  const { limit, windowMs } = RATE_LIMITS[bucket];
  const buckets = getBuckets();
  const key = `${bucket}\n${client}`;
  let entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    if (!entry && buckets.size >= MAX_TRACKED_CLIENTS) {
      pruneBuckets(buckets, now);
      if (buckets.size >= MAX_TRACKED_CLIENTS) return Math.ceil(windowMs / 1000);
    }
    entry = { count: 0, resetAt: now + windowMs };
    buckets.set(key, entry);
  }
  if (entry.count >= limit) return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  entry.count++;
  return 0;
}

/**
 * Apply the per-client limit for a route. Returns a 429 Response when the
 * client is over the limit, or null when the request may proceed.
 */
export function rateLimitResponse(request, bucket, now = Date.now()) {
  const client = request.headers.get(CLIENT_ADDRESS_HEADER) || "unknown";
  const retryAfter = takeRateLimit(bucket, client, now);
  if (!retryAfter) return null;
  return Response.json(
    { error: "Too many requests. Please wait a few minutes and try again." },
    {
      status: 429,
      headers: { "Cache-Control": "no-store", "Retry-After": String(retryAfter) },
    },
  );
}

export function resetRateLimitsForTests() {
  getBuckets().clear();
}
