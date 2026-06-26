import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const KEY_BYTES = 32;

function getPepper(): string {
  const pepper = process.env.API_KEY_PEPPER;
  if (!pepper) {
    throw new Error(
      'API_KEY_PEPPER env var is required for API key hashing.',
    );
  }
  return pepper;
}

/**
 * Generate a cryptographically random API key (256 bits of entropy).
 * Returns a URL-safe base64 string (~43 chars). The raw key is never
 * persisted; only its hashed form is stored in the database.
 */
export function generateRawApiKey(): string {
  return randomBytes(KEY_BYTES).toString('base64url');
}

/**
 * Hash a raw API key using HMAC-SHA256 with a server-side pepper.
 * The pepper is read from the API_KEY_PEPPER env var at call time.
 * The raw key is never stored or logged after this point.
 */
export function hashApiKey(raw: string): string {
  return createHmac('sha256', getPepper()).update(raw).digest('hex');
}

/**
 * Verify that a raw API key matches a stored hash, using a
 * constant-time comparison to prevent timing attacks.
 */
export function verifyApiKey(raw: string, hash: string): boolean {
  const computed = hashApiKey(raw);
  const computedBuf = Buffer.from(computed, 'hex');
  const hashBuf = Buffer.from(hash, 'hex');
  if (computedBuf.length !== hashBuf.length) return false;
  return timingSafeEqual(computedBuf, hashBuf);
}