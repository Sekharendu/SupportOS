import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { runMigrations } from '../src/migrate.js';
import type { Pool } from '../src/db-client.js';

const ADMIN_URL =
  process.env.TEST_DB_ADMIN_URL ?? 'postgres://supportos:supportos@localhost:5432/postgres';
const TEST_URL =
  process.env.DATABASE_URL_TEST ?? 'postgres://supportos:supportos@localhost:5432/supportos_test';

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

interface ColumnRow {
  table_name: string;
  column_name: string;
  type_name: string;
  not_null: boolean;
  default_expr: string | null;
}

interface FkRow {
  name: string;
  table_name: string;
  column_name: string;
  ref_table: string;
  ref_column: string;
}

let pool: Pool;

const adminReachable = await probe(ADMIN_URL);

describe.skipIf(!adminReachable)('database migrations (integration)', () => {
  beforeAll(async () => {
    // Dedicated test database; never the dev/supportos database.
    await adminExec('DROP DATABASE IF EXISTS supportos_test');
    await adminExec('CREATE DATABASE supportos_test');
    pool = new pg.Pool({ connectionString: TEST_URL, max: 4 });
    await runMigrations({ direction: 'up', databaseUrl: TEST_URL });
  }, 60_000);

  afterAll(async () => {
    if (pool) await pool.end();
    // Dropping the test database removes everything regardless of migration state.
    await adminExec('DROP DATABASE IF EXISTS supportos_test');
  }, 60_000);

  const expectedTables = [
    'organizations',
    'users',
    'documents',
    'document_chunks',
    'conversations',
    'messages',
    'api_usage_logs',
    'audit_logs',
  ];

  it('creates all 8 core tables in the public schema', async () => {
    const { rows } = await pool.query<{
      table_name: string;
    }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`);
    const tableNames = new Set(rows.map((r) => r.table_name));
    for (const t of expectedTables) {
      expect(tableNames.has(t), `missing table ${t}`).toBe(true);
    }
  });

  it('enables the pgvector extension', async () => {
    const { rows } = await pool.query<{ extname: string }>(
      `SELECT extname FROM pg_extension WHERE extname = 'vector'`,
    );
    expect(rows.length).toBe(1);
    expect(rows[0]?.extname).toBe('vector');
  });

  it('defines document_chunks.embedding as VECTOR(1536)', async () => {
    const { rows } = await pool.query<{ type_name: string }>(
      `SELECT pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'document_chunks' AND a.attname = 'embedding'`,
    );
    expect(rows.length).toBe(1);
    expect(rows[0]?.type_name).toBe('vector(1536)');
  });

  it('matches every column type/not-null/default per the build plan', async () => {
    const { rows } = await pool.query<ColumnRow>(
      `SELECT
         c.relname AS table_name,
         a.attname AS column_name,
         pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name,
         a.attnotnull AS not_null,
         pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expr
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY c.relname, a.attnum`,
    );

    const byTable = new Map<string, Map<string, ColumnRow>>();
    for (const r of rows) {
      let cols = byTable.get(r.table_name);
      if (!cols) {
        cols = new Map();
        byTable.set(r.table_name, cols);
      }
      cols.set(r.column_name, r);
    }

    const expectations: Record<string, Array<[string, string, boolean, string | null]>> = {
      organizations: [
        ['id', 'uuid', true, 'gen_random_uuid()'],
        ['name', 'text', true, null],
        ['api_key_hash', 'text', true, null],
        ['rate_limit_per_min', 'integer', false, '60'],
        ['created_at', 'timestamp with time zone', false, 'now()'],
      ],
      users: [
        ['id', 'uuid', true, 'gen_random_uuid()'],
        ['organization_id', 'uuid', false, null],
        ['email', 'text', true, null],
        ['role', 'text', true, "'member'::text"],
        ['created_at', 'timestamp with time zone', false, 'now()'],
      ],
      documents: [
        ['id', 'uuid', true, 'gen_random_uuid()'],
        ['organization_id', 'uuid', false, null],
        ['title', 'text', true, null],
        ['source_type', 'text', true, null],
        ['status', 'text', true, "'pending'::text"],
        ['created_at', 'timestamp with time zone', false, 'now()'],
      ],
      document_chunks: [
        ['id', 'uuid', true, 'gen_random_uuid()'],
        ['document_id', 'uuid', false, null],
        ['organization_id', 'uuid', false, null],
        ['content', 'text', true, null],
        ['embedding', 'vector(1536)', false, null],
        ['created_at', 'timestamp with time zone', false, 'now()'],
      ],
      conversations: [
        ['id', 'uuid', true, 'gen_random_uuid()'],
        ['organization_id', 'uuid', false, null],
        ['status', 'text', true, "'ai_handling'::text"],
        ['created_at', 'timestamp with time zone', false, 'now()'],
      ],
      messages: [
        ['id', 'uuid', true, 'gen_random_uuid()'],
        ['conversation_id', 'uuid', false, null],
        ['role', 'text', true, null],
        ['content', 'text', true, null],
        ['confidence_score', 'double precision', false, null],
        ['created_at', 'timestamp with time zone', false, 'now()'],
      ],
      api_usage_logs: [
        ['id', 'uuid', true, 'gen_random_uuid()'],
        ['organization_id', 'uuid', false, null],
        ['endpoint', 'text', true, null],
        ['status_code', 'integer', true, null],
        ['created_at', 'timestamp with time zone', false, 'now()'],
      ],
      audit_logs: [
        ['id', 'uuid', true, 'gen_random_uuid()'],
        ['organization_id', 'uuid', false, null],
        ['actor_id', 'uuid', false, null],
        ['action', 'text', true, null],
        ['metadata', 'jsonb', false, null],
        ['created_at', 'timestamp with time zone', false, 'now()'],
      ],
    };

    for (const [table, cols] of Object.entries(expectations)) {
      const actual = byTable.get(table);
      expect(actual, `table ${table} missing`).toBeDefined();
      for (const [col, type, notNull, def] of cols) {
        const row = actual?.get(col);
        expect(row, `column ${table}.${col} missing`).toBeDefined();
        expect(row?.type_name, `type for ${table}.${col}`).toBe(type);
        expect(row?.not_null, `not_null for ${table}.${col}`).toBe(notNull);
        expect(row?.default_expr ?? null, `default for ${table}.${col}`).toBe(def);
      }
    }
  });

  it('creates the exact 8 foreign keys with matching references', async () => {
    const { rows } = await pool.query<FkRow>(
      `SELECT
         con.conname AS name,
         c.relname AS table_name,
         ac.attname AS column_name,
         fc.relname AS ref_table,
         afc.attname AS ref_column
       FROM pg_constraint con
       JOIN pg_class c ON c.oid = con.conrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_class fc ON fc.oid = con.confrelid
       JOIN pg_attribute ac ON ac.attrelid = con.conrelid AND ac.attnum = ANY(con.conkey)
       JOIN pg_attribute afc ON afc.attrelid = con.confrelid AND afc.attnum = ANY(con.confkey)
       WHERE n.nspname = 'public' AND con.contype = 'f'
       ORDER BY c.relname`,
    );

    const expectedFks: Array<[string, string, string, string]> = [
      ['users', 'organization_id', 'organizations', 'id'],
      ['documents', 'organization_id', 'organizations', 'id'],
      ['document_chunks', 'document_id', 'documents', 'id'],
      ['document_chunks', 'organization_id', 'organizations', 'id'],
      ['conversations', 'organization_id', 'organizations', 'id'],
      ['messages', 'conversation_id', 'conversations', 'id'],
      ['api_usage_logs', 'organization_id', 'organizations', 'id'],
      ['audit_logs', 'organization_id', 'organizations', 'id'],
    ];

    expect(rows.length).toBe(expectedFks.length);

    const actual = new Set(
      rows.map((r) => `${r.table_name}|${r.column_name}|${r.ref_table}|${r.ref_column}`),
    );
    for (const [t, c, rt, rc] of expectedFks) {
      expect(actual.has(`${t}|${c}|${rt}|${rc}`), `missing FK ${t}.${c} -> ${rt}.${rc}`).toBe(true);
    }
  });

  it('does not add a foreign key on audit_logs.actor_id', async () => {
    const { rows } = await pool.query<FkRow>(
      `SELECT con.conname AS name
       FROM pg_constraint con
       JOIN pg_class c ON c.oid = con.conrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute ac ON ac.attrelid = con.conrelid AND ac.attnum = ANY(con.conkey)
       WHERE n.nspname = 'public' AND c.relname = 'audit_logs' AND ac.attname = 'actor_id'
         AND con.contype = 'f'`,
    );
    expect(rows.length).toBe(0);
  });

  it('drops all core tables after running migrations down', async () => {
    // Drain the pool used for assertions, then run down out-of-band.
    await pool.end();
    pool = new pg.Pool({ connectionString: TEST_URL, max: 4 });
    await runMigrations({ direction: 'down', databaseUrl: TEST_URL });

    const { rows } = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    const remaining = new Set(rows.map((r) => r.table_name));
    for (const t of expectedTables) {
      expect(remaining.has(t), `table ${t} should have been dropped`).toBe(false);
    }
  });
});