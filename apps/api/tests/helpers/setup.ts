import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createClient as createRedisClient, type RedisClientType } from 'redis';
import pg from 'pg';
import { runMigrations } from '@supportos/db';

// Load .env so API_KEY_PEPPER, DATABASE_URL, REDIS_URL etc. are available
// to the integration tests without requiring manual env export.
try {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (process as any).loadEnvFile?.();
} catch {
  /* no .env file present */
}

const ADMIN_URL =
  process.env.TEST_DB_ADMIN_URL ?? 'postgres://supportos:supportos@localhost:5432/postgres';
const TEST_URL =
  process.env.DATABASE_URL_TEST ??
  'postgres://supportos:supportos@localhost:5432/supportos_test';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const TEST_REDIS_DB = 1;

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

async function probeRedis(url: string, db: number): Promise<boolean> {
  try {
    const client = createRedisClient({ url, database: db }) as RedisClientType;
    await client.connect();
    await client.ping();
    await client.disconnect();
    return true;
  } catch {
    return false;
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
  redisReachable: boolean;
  pepperReady: boolean;
  supabaseReady: boolean;
  testUrl: string;
  adminUrl: string;
}

export async function probeEnv(): Promise<IntegrationEnv> {
  const adminReachable = await probe(ADMIN_URL);
  const redisReachable = await probeRedis(REDIS_URL, TEST_REDIS_DB);
  const pepperReady = Boolean(process.env.API_KEY_PEPPER);
  const supabaseReady = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
  return { adminReachable, redisReachable, pepperReady, supabaseReady, testUrl: TEST_URL, adminUrl: ADMIN_URL };
}

/** Supabase+Page signup tests need Postgres + Supabase. */
export function signupIntegrationReady(env: IntegrationEnv): boolean {
  return env.adminReachable && env.supabaseReady;
}

/** Middleware tests need Postgres + Redis + API_KEY_PEPPER (no Supabase). */
export function middlewareIntegrationReady(env: IntegrationEnv): boolean {
  return env.adminReachable && env.redisReachable && env.pepperReady;
}

/** E2E tests need ALL four: Postgres + Redis + Supabase + API_KEY_PEPPER. */
export function e2eIntegrationReady(env: IntegrationEnv): boolean {
  return (
    env.adminReachable &&
    env.redisReachable &&
    env.pepperReady &&
    env.supabaseReady
  );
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

export async function setupTestRedis(): Promise<RedisClientType> {
  const client = createRedisClient({ url: REDIS_URL, database: TEST_REDIS_DB }) as RedisClientType;
  await client.connect();
  await client.flushDb();
  return client;
}

export async function teardownTestRedis(client: RedisClientType): Promise<void> {
  try {
    await client.flushDb();
    await client.disconnect();
  } catch {
    /* ignore */
  }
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