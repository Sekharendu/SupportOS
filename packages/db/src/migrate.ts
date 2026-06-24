import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runner } from 'node-pg-migrate';

try {
  // Load a local .env if present (Node 20.6+). Non-fatal if missing.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (process as any).loadEnvFile?.();
} catch {
  /* no .env file present — ignore */
}

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(here, '..', 'migrations');

export interface RunOptions {
  direction: 'up' | 'down';
  databaseUrl?: string;
  count?: number;
}

export async function runMigrations({
  direction,
  databaseUrl,
  count,
}: RunOptions): Promise<void> {
  const url = databaseUrl ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is required (env var or runOptions.databaseUrl).',
    );
  }

  await runner({
    databaseUrl: url,
    dir: migrationsDir,
    direction,
    count: count ?? Number.POSITIVE_INFINITY,
    migrationsTable: 'pgmigrations',
    migrationsSchema: 'public',
    createMigrationsSchema: false,
    noLock: false,
    log: (msg) => {
      console.log(msg);
    },
  });
}

export async function createMigration(name: string): Promise<void> {
  const stamp = Date.now();
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const filename = `${stamp}_${slug || 'migration'}.js`;
  const filepath = resolve(migrationsDir, filename);
  const { writeFile } = await import('node:fs/promises');
  await writeFile(filepath, template, { encoding: 'utf-8' });
  console.log(`Created migration: ${filepath}`);
}

const template = `/**
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
export const up = (pgm) => {
  // TODO: implement forward migration
};

/**
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
export const down = (pgm) => {
  // TODO: implement reverse migration
};
`;

async function main(): Promise<void> {
  const command = process.argv[2] ?? '';
  if (command === 'up' || command === 'down') {
    const countArg = process.argv[3];
    const opts: RunOptions = { direction: command };
    if (countArg !== undefined && countArg !== '') opts.count = Number(countArg);
    await runMigrations(opts);
    return;
  }
  if (command === 'create') {
    const name = process.argv[3] ?? '';
    if (!name) throw new Error('Usage: migrate create <name>');
    await createMigration(name);
    return;
  }
  throw new Error(`Unknown command "${command}". Usage: migrate up|down|create`);
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(process.argv[1]).href === import.meta.url;

if (invokedDirectly) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}