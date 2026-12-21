import type { IncomingMessage } from "node:http";

export const CLIENT_ADDRESS_HEADER: string;
export type RateLimitBucket = "games" | "feedback" | "room-create";
export const RATE_LIMITS: Record<
  RateLimitBucket,
  { limit: number; windowMs: number }
>;
export function normalizeAddress(address: string | undefined | null): string;
export function resolveClientAddress(
  req: Pick<IncomingMessage, "headers" | "socket">,
  env?: Record<string, string | undefined>,
): string;
export function takeRateLimit(
  bucket: RateLimitBucket,
  client: string,
  now?: number,
): number;
export function rateLimitResponse(
  request: Request,
  bucket: RateLimitBucket,
  now?: number,
): Response | null;
export function resetRateLimitsForTests(): void;
