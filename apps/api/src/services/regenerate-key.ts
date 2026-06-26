import type { Pool } from 'pg';
import { generateRawApiKey, hashApiKey } from '../crypto/api-keys.js';

export interface RegenerateResult {
  apiKey: string;
}

/**
 * Generate a new API key for an existing organization, replace the
 * stored hash, and return the raw key exactly once. The previous key
 * is immediately invalidated.
 */
export async function regenerateApiKey(
  pool: Pool,
  orgId: string,
): Promise<RegenerateResult> {
  const rawApiKey = generateRawApiKey();
  const apiKeyHash = hashApiKey(rawApiKey);

  await pool.query(
    `UPDATE organizations SET api_key_hash = $1 WHERE id = $2`,
    [apiKeyHash, orgId],
  );

  return { apiKey: rawApiKey };
}