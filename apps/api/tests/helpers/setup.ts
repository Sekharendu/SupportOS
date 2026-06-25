import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import pg from 'pg';
import { runMigrations } from '@supportos/db';

const ADMIN_URL =
  process.env.TEST_DB_ADMIN_URL ?? 'postgres://supportos:supportos@localhost:5432/postgres';
const TEST_URL =
  process.env.DATABASE_URL_TEST ??
  'postgres://supportos:supportos@localhost:5432/supportos_test';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function probe(url: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3_000 });
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    try {
      await client.end();
    } catch {
      /* ignore */
    }
  }
}

async function adminExec(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: ADMIN_URL });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export interface IntegrationEnv {
  adminReachable: boolean;
  supabaseReady: boolean;
  testUrl: string;
  adminUrl: string;
}

export async function probeEnv(): Promise<IntegrationEnv> {
  const adminReachable = await probe(ADMIN_URL);
  const supabaseReady = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
  return { adminReachable, supabaseReady, testUrl: TEST_URL, adminUrl: ADMIN_URL };
}

export function integrationReady(env: IntegrationEnv): boolean {
  return env.adminReachable && env.supabaseReady;
}

export async function setupTestDatabase(): Promise<pg.Pool> {
  await adminExec('DROP DATABASE IF EXISTS supportos_test');
  await adminExec('CREATE DATABASE supportos_test');
  await runMigrations({ direction: 'up', databaseUrl: TEST_URL });
  return new pg.Pool({ connectionString: TEST_URL, max: 4 });
}

export async function teardownTestDatabase(): Promise<void> {
  await adminExec('DROP DATABASE IF EXISTS supportos_test');
}

export function buildSupabaseAdmin(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  }
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Delete a Supabase auth user, no-throw. Used for test cleanup. */
export async function safeDeleteUser(
  supabaseAdmin: SupabaseClient,
  userId: string,
): Promise<void> {
  try {
    await supabaseAdmin.auth.admin.deleteUser(userId);
  } catch {
    /* ignore */
  }
}

let counter = 0;
export function uniqueEmail(prefix = 'owner'): string {
  counter += 1;
  return `${prefix}+${process.pid}-${counter}@test.supportos.local`;
}

let nameCounter = 0;
export function uniqueOrgName(prefix = 'Acme'): string {
  nameCounter += 1;
  return `${prefix} ${nameCounter}-${process.pid}`;
}