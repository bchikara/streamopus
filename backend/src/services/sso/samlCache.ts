import crypto from 'node:crypto';
import Redis from 'ioredis';
import type { CacheItem, CacheProvider } from '@node-saml/node-saml';
import { redisOptions } from '../../config/redis';
import { logger } from '../../utils/logger';

/**
 * The two memories @node-saml/node-saml asks for (services/sso/saml.ts):
 *
 * - Request IDs: never kept in the library's cache. A SAML sign-in's
 *   AuthnRequest ID lives on its SsoAttempt, which the ACS has already claimed
 *   once for this browser (models/Sso.ts); `requestCache(id)` answers only
 *   for that one ID and consumes it once.
 * - Assertion IDs (replay): `SET NX PX` in Redis until the assertion would
 *   expire, shared by every API instance. Redis unreachable = the sign-in is
 *   refused (fail closed: a replay check that cannot run is not a pass).
 */

let client: Redis | null = null;
function redis(): Redis {
  if (!client) {
    client = new Redis(redisOptions({ maxRetriesPerRequest: 1, enableOfflineQueue: true }));
    client.on('error', (e: Error) => logger.debug('SAML replay cache: Redis unavailable', { error: e.message }));
  }
  return client;
}

const keyOf = (key: string): string => `saml:seen:${crypto.createHash('sha256').update(key).digest('hex')}`;

/** Remembers an assertion ID until it expires; false when it was already seen. Throws when Redis cannot answer. */
export async function rememberAssertion(key: string, expiresAtMs: number): Promise<boolean> {
  const ttl = Math.max(1000, Math.ceil(expiresAtMs - Date.now()));
  const r = await redis().set(keyOf(key), '1', 'PX', ttl, 'NX');
  return r === 'OK';
}

/** The cache for one ACS call: knows `requestId` only, once; assertion IDs go to Redis. */
export function requestCache(requestId: string): CacheProvider {
  let live = true;
  const item = (): CacheItem => ({ value: new Date().toISOString(), createdAt: Date.now() });
  const take = async (key: string | null): Promise<string | null> => {
    if (!live || key !== requestId) return null;
    live = false;
    return item().value;
  };
  return {
    saveAsync: async () => null,
    getAsync: async (key) => (live && key === requestId ? item().value : null),
    removeAsync: take,
    consumeAsync: take,
    saveIfAbsentAsync: (key, _value, expiresAtMs) => rememberAssertion(key, expiresAtMs),
  };
}

/** The cache while making an AuthnRequest: the ID is stored on the SsoAttempt by the caller, nothing here. */
export const startCache: CacheProvider = {
  saveAsync: async (_key, value) => ({ value, createdAt: Date.now() }),
  getAsync: async () => null,
  removeAsync: async () => null,
  consumeAsync: async () => null,
  saveIfAbsentAsync: async () => false,
};
