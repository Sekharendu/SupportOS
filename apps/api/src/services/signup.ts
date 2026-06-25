import type { SupabaseClient } from '@supabase/supabase-js';
import type { Pool, PoolClient } from 'pg';
import type { SignupInput } from '../validation/index.js';

export interface SignupResult {
  organizationId: string;
  userId: string;
  email: string;
}

export type SignupDeps = {
  supabaseAdmin: SupabaseClient;
  pool: Pool;
};

/**
 * Supabase reports an already-registered email as an error with
 * message "User already registered". We normalize that to a typed
 * error the route handler can map to HTTP 409.
 */
export class DuplicateEmailError extends Error {
  public readonly email: string;
  constructor(email: string) {
    super('Email already registered');
    this.name = 'DuplicateEmailError';
    this.email = email;
  }
}

export class AuthUserCreateError extends Error {
  public readonly causeMessage: string;
  constructor(message: string, causeMessage: string) {
    super(message);
    this.name = 'AuthUserCreateError';
    this.causeMessage = causeMessage;
  }
}

/**
 * Thrown when the DB transaction (org + users inserts) was rolled back
 * AND the compensating deleteUser call also failed. Carries the auth
 * user id so callers/tests can reconcile. Also used to surface rollback
 * on forced-failure paths in tests; carries the authUserId in either case.
 */
export class SignupRollbackError extends Error {
  public readonly authUserId: string;
  public readonly email: string;
  public readonly cleanupFailed: boolean;
  constructor(
    message: string,
    authUserId: string,
    email: string,
    cleanupFailed: boolean,
  ) {
    super(message);
    this.name = 'SignupRollbackError';
    this.authUserId = authUserId;
    this.email = email;
    this.cleanupFailed = cleanupFailed;
  }
}

export interface SignupOptions {
  /**
   * TEST-ONLY HOOK. When true, the service throws after the organization
   * row is inserted (but before the users row). This forces a DB rollback
   * and exercises the compensating Supabase-user-delete path. Production
   * code MUST NEVER set this. There is no production caller that passes
   * SignupOptions at all.
   */
  failAfterOrgInsert?: boolean;
}

const EMAIL_ALREADY_REGISTERED = 'User already registered';

/**
 * Create a new organization and an owner user atomically (from the caller's
 * perspective). Because Supabase Auth users live in a separate physical
 * database (the Supabase project's own Postgres) than the app's tables, the
 * auth-user creation is NOT a participant in the app DB transaction. Instead
 * we use a compensating-action (Saga) pattern:
 *
 *   1. Create the Supabase auth user (admin API, email auto-confirmed).
 *   2. BEGIN a transaction on the app DB.
 *   3. INSERT organizations → INSERT users (id = auth user id, role='owner').
 *   4. COMMIT — done.
 *   5. On any failure in 2-4: ROLLBACK, then best-effort
 *      `admin.deleteUser(authUserId)`. If the delete itself fails we log
 *      loudly (console.error) AND write an `audit_logs` row so ops can
 *      reconcile the orphaned auth user. The thrown SignupRollbackError
 *      carries authUserId for the same reason.
 *
 * The `public.users.id` column is set explicitly to the Supabase auth user's
 * UUID (overriding its `DEFAULT gen_random_uuid()`), giving a 1:1 link to
 * `auth.users.id` without a schema migration. The Supabase JWT `sub` claim
 * will equal this id, which is what later auth middleware (Phase 4) matches.
 */
export async function createOrganizationAndOwner(
  deps: SignupDeps,
  input: SignupInput,
  opts: SignupOptions = {},
): Promise<SignupResult> {
  const email = input.email.trim();
  const orgName = input.organizationName.trim();

  // 1. Create the Supabase auth user.
  const { data, error } = await deps.supabaseAdmin.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
  });

  if (error) {
    if (error.message.includes(EMAIL_ALREADY_REGISTERED)) {
      throw new DuplicateEmailError(email);
    }
    throw new AuthUserCreateError(
      'Failed to create auth user',
      error.message,
    );
  }
  const authUserId = data.user.id;

  // 2-4. DB transaction: org + owner user.
  let client: PoolClient | null = null;
  try {
    client = await deps.pool.connect();
    await client.query('BEGIN');

    const orgResult = await client.query<{ id: string }>(
      `INSERT INTO organizations (name) VALUES ($1) RETURNING id`,
      [orgName],
    );
    const organizationId = orgResult.rows[0]!.id;

    if (opts.failAfterOrgInsert === true) {
      // TEST-ONLY: simulate a failure between the two inserts.
      throw new Error('__test_force_fail_after_org_insert__');
    }

    await client.query(
      `INSERT INTO users (id, organization_id, email, role)
       VALUES ($1, $2, $3, 'owner')`,
      [authUserId, organizationId, email],
    );

    await client.query('COMMIT');

    return { organizationId, userId: authUserId, email };
  } catch {
    // 5. Compensating cleanup: the transaction failed, so we must
    //    roll back the app DB and delete the orphaned Supabase auth user.
    let cleanupFailed = false;
    try {
      if (client) await client.query('ROLLBACK');
    } catch (rollbackErr) {
      // ROLLBACK itself can throw if the connection died; still proceed
      // to attempt the auth-user cleanup. The client will be released below.
      console.error('ROLLBACK failed during signup cleanup', rollbackErr);
    }

    // The Supabase auth user is otherwise orphaned: delete it. This call
    // cannot be part of the app-DB transaction (it lives in another DB),
    // hence the compensating action. If this fails too, we have an orphan
    // — we log and write an audit_logs row so ops can reconcile manually.
    try {
      const { error: deleteErr } =
        await deps.supabaseAdmin.auth.admin.deleteUser(authUserId);
      if (deleteErr) throw deleteErr;
    } catch (cleanupErr) {
      cleanupFailed = true;
      console.error(
        'CLEANUP_FAILED: orphaned Supabase auth user could not be deleted',
        { authUserId, email, error: String(cleanupErr) },
      );
      try {
        // Best-effort audit row on the SAME pool (fresh client, since the
        // rolled-back client may be unusable). organization_id is unknown
        // because the org insert was rolled back; we record what we have.
        await deps.pool.query(
          `INSERT INTO audit_logs (organization_id, actor_id, action, metadata)
           VALUES (NULL, $1, 'signup_cleanup_failed', $2)`,
          [authUserId, JSON.stringify({ email, error: String(cleanupErr) })],
        );
      } catch (auditErr) {
        console.error(
          'Could not write audit_logs row for orphaned auth user',
          { authUserId, email, error: String(auditErr) },
        );
      }
    }

    throw new SignupRollbackError(
      'Signup failed; transaction rolled back',
      authUserId,
      email,
      cleanupFailed,
    );
  } finally {
    if (client) client.release();
  }
}