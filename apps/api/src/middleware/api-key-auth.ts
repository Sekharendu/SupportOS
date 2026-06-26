import type { Request, Response, NextFunction } from 'express';
import { hashApiKey, verifyApiKey } from '../crypto/api-keys.js';
import { getMiddlewarePool } from './deps.js';
import type { OrgContext } from '../types/auth.js';

const API_KEY_HEADER = 'x-api-key';

/**
 * Middleware: extract the API key from the `X-API-Key` header, hash it
 * with the server pepper, and look up the matching organization. On
 * success, attaches `req.organization` and calls `next()`. On failure,
 * responds with 401.
 *
 * This middleware is composable and applied per-route, not globally.
 * It must run before `rateLimit` (which reads `req.organization`).
 */
export async function requireApiKey(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const rawKey = req.get(API_KEY_HEADER);
  if (!rawKey) {
    res.status(401).json({ error: 'Missing API key' });
    return;
  }

  const hash = hashApiKey(rawKey);

  const pool = getMiddlewarePool();
  const result = await pool.query<{
    id: string;
    name: string;
    rate_limit_per_min: number;
  }>(
    `SELECT id, name, rate_limit_per_min
     FROM organizations
     WHERE api_key_hash = $1`,
    [hash],
  );

  if (result.rows.length === 0) {
    res.status(401).json({ error: 'Invalid API key' });
    return;
  }

  const org = result.rows[0]!;
  const orgContext: OrgContext = {
    id: org.id,
    name: org.name,
    rate_limit_per_min: org.rate_limit_per_min,
  };

  req.organization = orgContext;
  next();
}

// Re-export for tests that need to pre-compute a valid hash
export { hashApiKey, verifyApiKey };