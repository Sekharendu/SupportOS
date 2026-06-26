import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { setSignupDepsForTests } from '../src/routes/organizations.js';
import {
  setMiddlewareDepsForTests,
} from '../src/middleware/deps.js';
import { hashApiKey, generateRawApiKey } from '../src/crypto/api-keys.js';
import {
  middlewareIntegrationReady,
  probeEnv,
  setupTestDatabase,
  teardownTestDatabase,
  setupTestRedis,
  teardownTestRedis,
  uniqueOrgName,
  type IntegrationEnv,
} from './helpers/setup.js';
import type { Pool } from 'pg';
import type { RedisClientType } from 'redis';

const env: IntegrationEnv = await probeEnv();

describe.skipIf(!middlewareIntegrationReady(env))(
  'Auth + rate-limit middleware (integration)',
  () => {
    let pool: Pool;
    let redis: RedisClientType;
    let rawKey: string;
    let orgId: string;
    let orgName: string;

    beforeAll(async () => {
      pool = await setupTestDatabase();
      redis = await setupTestRedis();
      setMiddlewareDepsForTests({ pool, redis });
      setSignupDepsForTests({ pool });

      // Insert a test organization with a known API key hash
      rawKey = generateRawApiKey();
      const hash = hashApiKey(rawKey);
      orgName = uniqueOrgName('MiddlewareTest');
      const result = await pool.query<{ id: string }>(
        `INSERT INTO organizations (name, api_key_hash, rate_limit_per_min)
         VALUES ($1, $2, 60) RETURNING id`,
        [orgName, hash],
      );
      orgId = result.rows[0]!.id;
    }, 60_000);

    afterAll(async () => {
      setMiddlewareDepsForTests(null);
      setSignupDepsForTests(null);
      if (redis) await teardownTestRedis(redis);
      if (pool) await pool.end();
      await teardownTestDatabase();
    }, 60_000);

    const app = () => createApp();

    it('resolves a valid API key to the correct organization (200)', async () => {
      const res = await request(app())
        .get('/api/v1/whoami')
        .set('X-API-Key', rawKey);

      expect(res.status).toBe(200);
      expect(res.body.organization_id).toBe(orgId);
      expect(res.body.name).toBe(orgName);
      expect(res.body.rate_limit_per_min).toBe(60);
    });

    it('rejects an invalid API key (401)', async () => {
      const res = await request(app())
        .get('/api/v1/whoami')
        .set('X-API-Key', 'this-is-not-a-valid-key');

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Invalid API key');
    });

    it('rejects a missing API key header (401)', async () => {
      const res = await request(app()).get('/api/v1/whoami');

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Missing API key');
    });

    it('enforces rate limit and returns 429 when exceeded', async () => {
      // Use a dedicated org with rate_limit_per_min = 2
      const testKey = generateRawApiKey();
      const testHash = hashApiKey(testKey);
      const testOrg = await pool.query<{ id: string }>(
        `INSERT INTO organizations (name, api_key_hash, rate_limit_per_min)
         VALUES ($1, $2, 2) RETURNING id`,
        [uniqueOrgName('RateLimitTest'), testHash],
      );
      const testOrgId = testOrg.rows[0]!.id;

      // Flush Redis so we start in a clean window
      await redis.flushDb();

      // Wait until we have at least 5 seconds left in the current minute
      const secondsInMinute = (Date.now() / 1000) % 60;
      if (secondsInMinute > 55) {
        await new Promise((r) => setTimeout(r, (60 - secondsInMinute) * 1000 + 100));
        await redis.flushDb();
      }

      // Call 1 — should succeed
      const r1 = await request(app())
        .get('/api/v1/whoami')
        .set('X-API-Key', testKey);
      expect(r1.status).toBe(200);

      // Call 2 — should succeed
      const r2 = await request(app())
        .get('/api/v1/whoami')
        .set('X-API-Key', testKey);
      expect(r2.status).toBe(200);

      // Call 3 — should exceed limit → 429
      const r3 = await request(app())
        .get('/api/v1/whoami')
        .set('X-API-Key', testKey);
      expect(r3.status).toBe(429);
      expect(r3.body.error).toBe('Rate limit exceeded');
      expect(r3.body.retry_after).toEqual(expect.any(Number));
      expect(r3.headers['retry-after']).toBeTruthy();

      // Clean up test org
      await pool.query('DELETE FROM organizations WHERE id = $1', [testOrgId]);
    }, 60_000);

    it('regenerates key: new key works, old key invalid', async () => {
      // Regenerate
      const regenRes = await request(app())
        .post('/api/v1/organizations/regenerate-key')
        .set('X-API-Key', rawKey);

      expect(regenRes.status).toBe(201);
      const newKey = regenRes.body.api_key;
      expect(newKey).toEqual(expect.any(String));
      expect(newKey).not.toBe(rawKey);

      // New key works
      const whoamiNew = await request(app())
        .get('/api/v1/whoami')
        .set('X-API-Key', newKey);
      expect(whoamiNew.status).toBe(200);
      expect(whoamiNew.body.organization_id).toBe(orgId);

      // Old key is now invalid
      const whoamiOld = await request(app())
        .get('/api/v1/whoami')
        .set('X-API-Key', rawKey);
      expect(whoamiOld.status).toBe(401);

      rawKey = newKey; // update for subsequent tests
    }, 60_000);
  },
);