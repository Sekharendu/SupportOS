import { createPool, type Pool } from '@supportos/db';
import type { RedisClientType } from 'redis';
import { getRedisClient } from '../config/redis.js';

let override: {
  pool?: Pool;
  redis?: RedisClientType;
} | null = null;

/**
 * TEST-ONLY injector. Lets integration tests point the middleware at a
 * test database pool and a test Redis client. Production code never
 * calls this. Pass `null` to reset between tests.
 */
export function setMiddlewareDepsForTests(deps: {
  pool?: Pool;
  redis?: RedisClientType;
} | null): void {
  override = deps;
}

let cachedPool: Pool | null = null;

export function getMiddlewarePool(): Pool {
  if (override?.pool) return override.pool;
  if (!cachedPool) cachedPool = createPool({ max: 4 });
  return cachedPool;
}

export async function getMiddlewareRedis(): Promise<RedisClientType> {
  if (override?.redis) return override.redis;
  return getRedisClient();
}