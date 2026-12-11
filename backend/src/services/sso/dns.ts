import { promises as dnsPromises } from 'node:dns';
import { ssoEnv } from '../../config/envGroups/sso';

/**
 * TXT lookups for domain verification. With SSO_FAKE_DNS (tests only, never
 * in production) the records come from an in-memory table set through
 * POST /api/dev/fake-dns; otherwise from the system resolver, 5 s at most.
 * A name with no records (NXDOMAIN, NODATA) is an empty list, not an error.
 */

const fake = new Map<string, string[][]>();

export function setFakeTxt(name: string, value: string | null): void {
  const key = name.toLowerCase();
  if (value === null) { fake.delete(key); return; }
  fake.set(key, [...(fake.get(key) ?? []), [value]]);
}

const NOTHING = new Set(['ENOTFOUND', 'ENODATA', 'ENOTIMP', 'ESERVFAIL', 'NXDOMAIN']);

export async function resolveTxt(name: string): Promise<string[][]> {
  if (ssoEnv.SSO_FAKE_DNS) return fake.get(name.toLowerCase()) ?? [];
  const lookup = dnsPromises.resolveTxt(name);
  const timeout = new Promise<string[][]>((_, reject) => setTimeout(() => reject(new Error('DNS lookup timed out')), 5000));
  try {
    return await Promise.race([lookup, timeout]);
  } catch (e) {
    if (NOTHING.has((e as { code?: string }).code ?? '')) return [];
    throw e;
  }
}
