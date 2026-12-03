import type { RedisOptions } from 'ioredis';
import { env } from './env';

/**
 * How every Redis client in the app connects: Bull queues, the Socket.io
 * adapter, rate limits, leases, caches and the health probe.
 *
 * Local development: REDIS_HOST and REDIS_PORT (defaults 127.0.0.1:6379).
 * Managed Redis (Redis Cloud, Upstash fixed plans, a host's managed Redis):
 * REDIS_URL (redis:// or rediss:// for TLS), or host/port plus REDIS_PASSWORD,
 * REDIS_USERNAME and REDIS_TLS. BullMQ-style queues need `maxmemory-policy
 * noeviction` on the server (docs/DEPLOY.md).
 */

export interface RedisSettings {
  REDIS_HOST: string;
  REDIS_PORT: number;
  REDIS_URL: string;
  REDIS_USERNAME: string;
  REDIS_PASSWORD: string;
  REDIS_TLS: boolean;
}

/** Pure, so the check can try any mix of settings. */
export function redisOptionsFrom(s: RedisSettings): RedisOptions {
  if (s.REDIS_URL) {
    const u = new URL(s.REDIS_URL);
    if (u.protocol !== 'redis:' && u.protocol !== 'rediss:') throw new Error(`REDIS_URL must start with redis:// or rediss://, got "${u.protocol}//"`);
    const db = Number(u.pathname.replace(/^\//, '') || 0);
    const tls = u.protocol === 'rediss:' || s.REDIS_TLS;
    return {
      host: u.hostname,
      port: Number(u.port || 6379),
      ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
      ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
      ...(Number.isInteger(db) && db > 0 ? { db } : {}),
      ...(tls ? { tls: { servername: u.hostname } } : {}),
    };
  }
  return {
    host: s.REDIS_HOST,
    port: s.REDIS_PORT,
    ...(s.REDIS_USERNAME ? { username: s.REDIS_USERNAME } : {}),
    ...(s.REDIS_PASSWORD ? { password: s.REDIS_PASSWORD } : {}),
    ...(s.REDIS_TLS ? { tls: { servername: s.REDIS_HOST } } : {}),
  };
}

const base = redisOptionsFrom(env);

/** Connection options for a new client; `extra` adds per-client settings (timeouts, offline queue). */
export function redisOptions(extra: RedisOptions = {}): RedisOptions {
  return { ...base, ...extra };
}
