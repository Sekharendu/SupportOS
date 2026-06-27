import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { setSignupDepsForTests } from '../src/routes/organizations.js';
import { setMiddlewareDepsForTests } from '../src/middleware/deps.js';
import {
  buildSupabaseAdmin,
  e2eIntegrationReady,
  probeEnv,
  safeDeleteUser,
  setupTestDatabase,
  setupTestRedis,
  teardownTestDatabase,
  teardownTestRedis,
  uniqueEmail,
  uniqueOrgName,
  type IntegrationEnv,
} from './helpers/setup.js';
import type { Pool } from 'pg';
import type { RedisClientType } from 'redis';
import type { SupabaseClient } from '@supabase/supabase-js';

const env: IntegrationEnv = await probeEnv();

async function countRows(pool: Pool, table: string): Promise<number> {
  const { rows } = await pool.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM ${table}`,
  );
  return Number(rows[0]!.count);
}

async function waitForFreshMinuteWindow(): Promise<void> {
  const secondsInMinute = (Date.now() / 1000) % 60;
  if (secondsInMinute > 55) {
    const waitMs = (60 - secondsInMinute) * 1000 + 200;
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

describe.skipIf(!e2eIntegrationReady(env))(
  'Phase 1 end-to-end flow (integration)',
  () => {
    let pool: Pool;
    let redis: RedisClientType;
    let supabaseAdmin: SupabaseClient;
    let apiKey: string;
    let orgId: string;
    let userId: string;
    const email = uniqueEmail('e2e');
    const orgName = uniqueOrgName('E2E');

    beforeAll(async () => {
      pool = await setupTestDatabase();
      redis = await setupTestRedis();
      supabaseAdmin = buildSupabaseAdmin();
      setSignupDepsForTests({ supabaseAdmin, pool });
      setMiddlewareDepsForTests({ pool, redis });
    }, 60_000);

    afterAll(async () => {
      if (userId) await safeDeleteUser(supabaseAdmin, userId);
      setSignupDepsForTests(null);
      setMiddlewareDepsForTests(null);
      if (redis) await teardownTestRedis(redis);
      if (pool) await pool.end();
      await teardownTestDatabase();
    }, 60_000);

    it('runs the full signup → key → auth → rate-limit → DB-correct sequence', async () => {
      const app = createApp();

      // ── 1. Sign up a new organization ──────────────────────────
      const signupRes = await request(app)
        .post('/api/v1/organizations/signup')
        .set('Content-Type', 'application/json')
        .send({
          organization_name: orgName,
          email,
          password: 'S3cret!xx',
        });

      expect(signupRes.status).toBe(201);
      expect(signupRes.body.organization_id).toEqual(expect.any(String));
      expect(signupRes.body.user_id).toEqual(expect.any(String));
      expect(signupRes.body.email).toBe(email);
      expect(signupRes.body.api_key).toEqual(expect.any(String));
      expect(signupRes.body.api_key.length).toBeGreaterThanOrEqual(40);

      orgId = signupRes.body.organization_id;
      userId = signupRes.body.user_id;
      apiKey = signupRes.body.api_key;

      // ── 2. DB snapshot: correct rows, no orphans, no audit logs ──
      const orgRows = await pool.query<{ id: string; name: string; api_key_hash: string }>(
        `SELECT id, name, api_key_hash FROM organizations`,
      );
      expect(orgRows.rows).toHaveLength(1);
      expect(orgRows.rows[0]!.id).toBe(orgId);
      expect(orgRows.rows[0]!.name).toBe(orgName);
      expect(orgRows.rows[0]!.api_key_hash).toMatch(/^[0-9a-f]{64}$/);
      // The raw key is NOT stored anywhere — hash only.
      expect(orgRows.rows[0]!.api_key_hash).not.toContain(apiKey);

      const userRows = await pool.query<{
        id: string;
        email: string;
        role: string;
        organization_id: string;
      }>(`SELECT id, email, role, organization_id FROM users`);
      expect(userRows.rows).toHaveLength(1);
      expect(userRows.rows[0]!.id).toBe(userId);
      expect(userRows.rows[0]!.email).toBe(email);
      expect(userRows.rows[0]!.role).toBe('owner');
      expect(userRows.rows[0]!.organization_id).toBe(orgId);

      // No audit logs in Phase 1 (only on cleanup-failure path, which didn't fire).
      expect(await countRows(pool, 'audit_logs')).toBe(0);
      // All other tables should be empty.
      for (const table of [
        'documents',
        'document_chunks',
        'conversations',
        'messages',
        'api_usage_logs',
      ]) {
        expect(await countRows(pool, table)).toBe(0);
      }

      // ── 3. Authenticated request with the API key ──────────────
      const whoamiRes = await request(app)
        .get('/api/v1/whoami')
        .set('X-API-Key', apiKey);

      expect(whoamiRes.status).toBe(200);
      expect(whoamiRes.body.organization_id).toBe(orgId);
      expect(whoamiRes.body.name).toBe(orgName);
      expect(whoamiRes.body.rate_limit_per_min).toBe(60);
      // Rate-limit headers present.
      expect(whoamiRes.headers['x-ratelimit-limit']).toBeDefined();
      expect(whoamiRes.headers['x-ratelimit-remaining']).toBeDefined();
      expect(whoamiRes.headers['x-ratelimit-reset']).toBeDefined();

      // ── 4. Supabase auth user exists with matching email ───────
      const { data: authData, error: authError } =
        await supabaseAdmin.auth.admin.getUserById(userId);
      expect(authError).toBeNull();
      expect(authData.user?.email).toBe(email);

      // ── 5. Lower rate limit for fast testing + reset window ────
      await pool.query(
        `UPDATE organizations SET rate_limit_per_min = 3 WHERE id = $1`,
        [orgId],
      );
      await redis.flushDb();
      await waitForFreshMinuteWindow();

      // ── 6. Exceed rate limit → 429 ─────────────────────────────
      const results: number[] = [];
      for (let i = 0; i < 4; i++) {
        const res = await request(app)
          .get('/api/v1/whoami')
          .set('X-API-Key', apiKey);
        results.push(res.status);
        if (i === 3) {
          // Assertions on the 4th call specifically.
          expect(res.status).toBe(429);
          expect(res.body.error).toBe('Rate limit exceeded');
          expect(res.body.retry_after).toEqual(expect.any(Number));
          expect(res.headers['retry-after']).toBeDefined();
        }
      }
      // First 3 calls succeed, 4th is rejected.
      expect(results.slice(0, 3)).toEqual([200, 200, 200]);
      expect(results[3]).toBe(429);

      // ── 7. Final DB state: unchanged, no orphans, no audit logs ─
      const finalOrgs = await pool.query<{ id: string }>(
        `SELECT id FROM organizations`,
      );
      expect(finalOrgs.rows).toHaveLength(1);
      expect(finalOrgs.rows[0]!.id).toBe(orgId);

      const finalUsers = await pool.query<{ id: string }>(
        `SELECT id FROM users`,
      );
      expect(finalUsers.rows).toHaveLength(1);
      expect(finalUsers.rows[0]!.id).toBe(userId);

      expect(await countRows(pool, 'audit_logs')).toBe(0);
      for (const table of [
        'documents',
        'document_chunks',
        'conversations',
        'messages',
        'api_usage_logs',
      ]) {
        expect(await countRows(pool, table)).toBe(0);
      }
    }, 90_000);
  },
);