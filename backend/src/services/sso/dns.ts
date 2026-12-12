import { promises as dnsPromises } from 'node:dns';
import { env } from '../../config/env';

/**
 * TXT and CNAME lookups for domain verification (single sign-on, custom
 * domains). With SSO_FAKE_DNS (tests only, never in production) the records
 * come from in-memory tables set through POST /api/dev/fake-dns; otherwise
 * from the system resolver, 5 s at most. A name with no records (NXDOMAIN,
 * NODATA) is an empty list, not an error.
 */

const fake = new Map<string, string[][]>();
const fakeCname = new Map<string, string>();

export function setFakeCname(name: string, value: string | null): void {
  const key = name.toLowerCase();
  if (value === null) fakeCname.delete(key); else fakeCname.set(key, value.toLowerCase());
}

export function setFakeTxt(name: string, value: string | null): void {
  const key = name.toLowerCase();
  if (value === null) { fake.delete(key); return; }
  fake.set(key, [...(fake.get(key) ?? []), [value]]);
}

const NOTHING = new Set(['ENOTFOUND', 'ENODATA', 'ENOTIMP', 'ESERVFAIL', 'NXDOMAIN']);

async function limited<T>(lookup: Promise<T[]>): Promise<T[]> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<T[]>((_, reject) => { timer = setTimeout(() => reject(new Error('DNS lookup timed out')), 5000); });
  try {
    return await Promise.race([lookup, timeout]);
  } catch (e) {
    if (NOTHING.has((e as { code?: string }).code ?? '')) return [];
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveTxt(name: string): Promise<string[][]> {
  if (env.SSO_FAKE_DNS) return fake.get(name.toLowerCase()) ?? [];
  return limited(dnsPromises.resolveTxt(name));
}

export async function resolveCname(name: string): Promise<string[]> {
  if (env.SSO_FAKE_DNS) { const v = fakeCname.get(name.toLowerCase()); return v ? [v] : []; }
  return limited(dnsPromises.resolveCname(name));
}
