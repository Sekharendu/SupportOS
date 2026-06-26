import type { Request, Response, NextFunction } from 'express';
import { getMiddlewareRedis } from './deps.js';

const WINDOW_SECONDS = 60;
const WINDOW_MS = WINDOW_SECONDS * 1000;

/**
 * Middleware: enforce a fixed-window rate limit per organization using
 * Redis. Must run AFTER `requireApiKey` (which sets `req.organization`).
 *
 * Algorithm (fixed window — stub for now; sliding window comes in Phase 4):
 *   1. Compute the current minute window: Math.floor(Date.now() / 60000).
 *   2. Redis key: `rate_limit:{org_id}:{window}`.
 *   3. INCR the counter. If the value is 1, set EXPIRE to 60 seconds.
 *   4. If count > rate_limit_per_min → 429 with retry_after.
 *   5. Else set rate-limit headers and call next().
 */
export async function rateLimit(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.organization) {
    res.status(500).json({ error: 'rateLimit middleware requires req.organization (run requireApiKey first)' });
    return;
  }

  const orgId = req.organization.id;
  const limit = req.organization.rate_limit_per_min;

  const window = Math.floor(Date.now() / WINDOW_MS);
  const redisKey = `rate_limit:${orgId}:${window}`;

  const redis = await getMiddlewareRedis();
  const count = await redis.incr(redisKey);
  if (count === 1) {
    await redis.expire(redisKey, WINDOW_SECONDS);
  }

  const remaining = Math.max(0, limit - count);
  const resetAt = (window + 1) * WINDOW_MS;
  const retryAfterSec = Math.ceil((resetAt - Date.now()) / 1000);

  res.setHeader('X-RateLimit-Limit', String(limit));
  res.setHeader('X-RateLimit-Remaining', String(remaining));
  res.setHeader('X-RateLimit-Reset', String(resetAt));

  if (count > limit) {
    res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
    res
      .status(429)
      .json({ error: 'Rate limit exceeded', retry_after: Math.max(1, retryAfterSec) });
    return;
  }

  req.rateLimit = { remaining, resetAt };
  next();
}