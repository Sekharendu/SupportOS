import { createClient, type RedisClientType } from 'redis';

let cached: RedisClientType | null = null;
let connecting: Promise<RedisClientType> | null = null;

export interface RedisClientOptions {
  url?: string;
  db?: number;
}

export function createRedisClient(opts: RedisClientOptions = {}): RedisClientType {
  const url = opts.url ?? process.env.REDIS_URL ?? 'redis://localhost:6379';
  const config: Record<string, unknown> = { url };
  if (opts.db !== undefined) {
    config.database = opts.db;
  }
  return createClient(config) as RedisClientType;
}

/**
 * Returns a memoized, pre-connected Redis client (singleton).
 * Safe to call concurrently: the first caller's connect promise is
 * shared by subsequent callers.
 */
export async function getRedisClient(): Promise<RedisClientType> {
  if (cached) return cached;
  if (!connecting) {
    connecting = (async () => {
      const client = createRedisClient();
      await client.connect();
      cached = client;
      return client;
    })();
  }
  return connecting;
}

/** Test helper: reset the cached client so a fresh one is created next time. */
export function __resetRedisClientForTests(): void {
  cached = null;
  connecting = null;
}