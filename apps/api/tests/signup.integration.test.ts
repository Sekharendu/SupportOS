import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { setSignupDepsForTests } from '../src/routes/organizations.js';
import {
  createOrganizationAndOwner,
  SignupRollbackError,
} from '../src/services/signup.js';
import {
  buildSupabaseAdmin,
  signupIntegrationReady,
  probeEnv,
  safeDeleteUser,
  setupTestDatabase,
  teardownTestDatabase,
  uniqueEmail,
  uniqueOrgName,
  type IntegrationEnv,
} from './helpers/setup.js';
import type { Pool } from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';

const env: IntegrationEnv = await probeEnv();

describe.skipIf(!signupIntegrationReady(env))('POST /api/v1/organizations/signup (integration)', () => {
  let pool: Pool;
  let supabaseAdmin: SupabaseClient;

  beforeAll(async () => {
    pool = await setupTestDatabase();
    supabaseAdmin = buildSupabaseAdmin();
    setSignupDepsForTests({ supabaseAdmin, pool });
  }, 60_000);

  afterAll(async () => {
    setSignupDepsForTests(null);
    if (pool) await pool.end();
    await teardownTestDatabase();
  }, 60_000);

  it('creates org + owner user atomically (happy path)', async () => {
    const email = uniqueEmail();
    const orgName = uniqueOrgName();
    const app = createApp();

    const res = await request(app)
      .post('/api/v1/organizations/signup')
      .send({ organization_name: orgName, email, password: 'S3cret!xx' });

    expect(res.status).toBe(201);
    expect(res.body.organization_id).toEqual(expect.any(String));
    expect(res.body.user_id).toEqual(expect.any(String));
    expect(res.body.email).toBe(email);

    const userId = res.body.user_id as string;
    const orgId = res.body.organization_id as string;

    // users row linked to org with role=owner, 1:1 id == auth uid
    const u = await pool.query(
      `SELECT id, organization_id, email, role FROM users WHERE id = $1`,
      [userId],
    );
    expect(u.rows).toHaveLength(1);
    expect(u.rows[0].role).toBe('owner');
    expect(u.rows[0].email).toBe(email);
    expect(u.rows[0].organization_id).toBe(orgId);

    // organizations row matches the requested name
    const o = await pool.query(
      `SELECT id, name FROM organizations WHERE id = $1`,
      [orgId],
    );
    expect(o.rows).toHaveLength(1);
    expect(o.rows[0].name).toBe(orgName);

    // Supabase auth user exists with matching email
    const { data, error } =
      await supabaseAdmin.auth.admin.getUserById(userId);
    expect(error).toBeNull();
    expect(data.user?.email).toBe(email);

    // cleanup
    await safeDeleteUser(supabaseAdmin, userId);
  }, 60_000);

  it('rejects duplicate email with 409 and no DB rows', async () => {
    const email = uniqueEmail('dup');
    // Pre-create an auth user (the "already registered" one).
    const created = await supabaseAdmin.auth.admin.createUser({
      email,
      password: 'S3cret!xx',
      email_confirm: true,
    });
    expect(created.error).toBeNull();
    const existingUserId = created.data.user.id;
    try {
      const app = createApp();
      const res = await request(app)
        .post('/api/v1/organizations/signup')
        .send({
          organization_name: uniqueOrgName('Dup'),
          email,
          password: 'S3cret!xx',
        });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: 'Email already registered' });

      // No organization row was inserted
      const orgs = await pool.query(
        `SELECT 1 FROM organizations WHERE name LIKE $1`,
        [`${uniqueOrgName('Dup')}_%`],
      );
      expect(orgs.rows).toHaveLength(0);

      // No users row created for this email
      const users = await pool.query(`SELECT 1 FROM users WHERE email = $1`, [
        email,
      ]);
      expect(users.rows).toHaveLength(0);

      // The pre-existing auth user is still there (no new one created).
      const stillThere = await supabaseAdmin.auth.admin.getUserById(
        existingUserId,
      );
      expect(stillThere.error).toBeNull();
      expect(stillThere.data.user.id).toBe(existingUserId);
    } finally {
      await safeDeleteUser(supabaseAdmin, existingUserId);
    }
  }, 60_000);

  it('rolls back the DB transaction and deletes the orphaned auth user on partial failure', async () => {
    const email = uniqueEmail('rollback');
    const orgName = uniqueOrgName('Rollback');

    let thrown: unknown;
    try {
      await createOrganizationAndOwner(
        { supabaseAdmin, pool },
        { organizationName: orgName, email, password: 'S3cret!xx' },
        { failAfterOrgInsert: true },
      );
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(SignupRollbackError);
    const rb = thrown as SignupRollbackError;
    expect(rb.cleanupFailed).toBe(false);

    // No organization row left behind
    const orgs = await pool.query(
      `SELECT 1 FROM organizations WHERE name = $1`,
      [orgName],
    );
    expect(orgs.rows).toHaveLength(0);

    // No users row left behind
    const users = await pool.query(
      `SELECT 1 FROM users WHERE email = $1`,
      [email],
    );
    expect(users.rows).toHaveLength(0);

    // The orphaned Supabase auth user was deleted by the compensating action.
    const { error, data } =
      await supabaseAdmin.auth.admin.getUserById(rb.authUserId);
    expect(data.user).toBeNull();
    expect(error).not.toBeNull();
  }, 60_000);

  it('writes an audit_logs row and logs when Supabase cleanup fails', async () => {
    const email = uniqueEmail('cleanupfail');
    const orgName = uniqueOrgName('CleanupFail');

    // A Supabase client whose deleteUser always rejects.
    const flakySupabase = {
      auth: {
        admin: {
          createUser: supabaseAdmin.auth.admin.createUser.bind(
            supabaseAdmin.auth.admin,
          ),
          deleteUser: async () => {
            throw new Error('simulated supabase outage');
          },
        },
      },
    } as unknown as SupabaseClient;

    let thrown: unknown;
    const { vi } = await import('vitest');
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await createOrganizationAndOwner(
        { supabaseAdmin: flakySupabase, pool },
        { organizationName: orgName, email, password: 'S3cret!xx' },
        { failAfterOrgInsert: true },
      );
    } catch (err) {
      thrown = err;
    } finally {
      consoleSpy.mockRestore();
    }

    expect(thrown).toBeInstanceOf(SignupRollbackError);
    const rb = thrown as SignupRollbackError;
    expect(rb.cleanupFailed).toBe(true);

    // An audit_logs row was written describing the orphan.
    const audits = await pool.query(
      `SELECT actor_id, action, metadata FROM audit_logs WHERE actor_id = $1 AND action = 'signup_cleanup_failed'`,
      [rb.authUserId],
    );
    expect(audits.rows).toHaveLength(1);
    expect(audits.rows[0].metadata).toEqual(expect.any(Object));

    // console.error was called with a cleanup-failed marker.
    expect(consoleSpy).toHaveBeenCalled();

    // Clean up the (now orphaned, not actually deleted) Supabase user.
    await safeDeleteUser(supabaseAdmin, rb.authUserId);
  }, 60_000);
});