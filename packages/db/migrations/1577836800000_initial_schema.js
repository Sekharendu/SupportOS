import { PgLiteral } from 'node-pg-migrate';

/**
 * Initial SupportOS schema (build plan section 4).
 * Creates the 8 core tables with a pgvector embedding column.
 * No indexes beyond PKs/FKs (vector indexes arrive in Phase 3).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
export const up = (pgm) => {
  pgm.createExtension('vector', { ifNotExists: true });

  // --- Tenancy ---
  pgm.createTable('organizations', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: PgLiteral.create('gen_random_uuid()'),
    },
    name: { type: 'text', notNull: true },
    api_key_hash: { type: 'text', notNull: true },
    rate_limit_per_min: { type: 'int', default: 60 },
    created_at: { type: 'timestamptz', default: PgLiteral.create('now()') },
  });

  pgm.createTable('users', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: PgLiteral.create('gen_random_uuid()'),
    },
    organization_id: { type: 'uuid', references: 'organizations(id)' },
    email: { type: 'text', notNull: true },
    role: {
      type: 'text',
      notNull: true,
      default: PgLiteral.create("'member'::text"),
    },
    created_at: { type: 'timestamptz', default: PgLiteral.create('now()') },
  });

  // --- Knowledge Base ---
  pgm.createTable('documents', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: PgLiteral.create('gen_random_uuid()'),
    },
    organization_id: { type: 'uuid', references: 'organizations(id)' },
    title: { type: 'text', notNull: true },
    source_type: { type: 'text', notNull: true },
    status: {
      type: 'text',
      notNull: true,
      default: PgLiteral.create("'pending'::text"),
    },
    created_at: { type: 'timestamptz', default: PgLiteral.create('now()') },
  });

  pgm.createTable('document_chunks', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: PgLiteral.create('gen_random_uuid()'),
    },
    document_id: { type: 'uuid', references: 'documents(id)' },
    organization_id: { type: 'uuid', references: 'organizations(id)' },
    content: { type: 'text', notNull: true },
    embedding: { type: 'vector(1536)', notNull: false },
    created_at: { type: 'timestamptz', default: PgLiteral.create('now()') },
  });

  // --- Conversations ---
  pgm.createTable('conversations', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: PgLiteral.create('gen_random_uuid()'),
    },
    organization_id: { type: 'uuid', references: 'organizations(id)' },
    status: {
      type: 'text',
      notNull: true,
      default: PgLiteral.create("'ai_handling'::text"),
    },
    created_at: { type: 'timestamptz', default: PgLiteral.create('now()') },
  });

  pgm.createTable('messages', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: PgLiteral.create('gen_random_uuid()'),
    },
    conversation_id: { type: 'uuid', references: 'conversations(id)' },
    role: { type: 'text', notNull: true },
    content: { type: 'text', notNull: true },
    // SQL FLOAT (no precision) normalizes to double precision (float8).
    confidence_score: { type: 'double precision', notNull: false },
    created_at: { type: 'timestamptz', default: PgLiteral.create('now()') },
  });

  // --- Platform Layer ---
  pgm.createTable('api_usage_logs', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: PgLiteral.create('gen_random_uuid()'),
    },
    organization_id: { type: 'uuid', references: 'organizations(id)' },
    endpoint: { type: 'text', notNull: true },
    status_code: { type: 'int', notNull: true },
    created_at: { type: 'timestamptz', default: PgLiteral.create('now()') },
  });

  pgm.createTable('audit_logs', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: PgLiteral.create('gen_random_uuid()'),
    },
    organization_id: { type: 'uuid', references: 'organizations(id)' },
    actor_id: { type: 'uuid', notNull: false },
    action: { type: 'text', notNull: true },
    metadata: { type: 'jsonb', notNull: false },
    created_at: { type: 'timestamptz', default: PgLiteral.create('now()') },
  });
};

/**
 * Reverse: drop tables in reverse FK dependency order.
 * The `vector` extension is intentionally left installed
 * (it is shared and also created by docker/postgres/init.sql).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
export const down = (pgm) => {
  pgm.dropTable('audit_logs');
  pgm.dropTable('api_usage_logs');
  pgm.dropTable('messages');
  pgm.dropTable('conversations');
  pgm.dropTable('document_chunks');
  pgm.dropTable('documents');
  pgm.dropTable('users');
  pgm.dropTable('organizations');
};