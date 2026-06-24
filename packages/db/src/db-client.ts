import pg from 'pg';

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;

export interface DbClientOptions {
  connectionString?: string;
  max?: number;
}

export function createPool(options: DbClientOptions = {}): Pool {
  const connectionString =
    options.connectionString ?? process.env.DATABASE_URL_TEST;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL_TEST (or options.connectionString) is required.',
    );
  }
  return new pg.Pool({ connectionString, max: options.max ?? 4 });
}

export function createPoolFromUrl(connectionString: string): Pool {
  return new pg.Pool({ connectionString, max: 4 });
}