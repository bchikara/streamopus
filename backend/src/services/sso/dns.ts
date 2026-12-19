import { promises as dnsPromises } from 'node:dns';
import { env } from '../../config/env';
import { noRecordsCode } from '../../utils/domainRecheckRules';

/**
 * TXT and CNAME lookups for domain verification (single sign-on, custom
 * domains). With SSO_FAKE_DNS (tests only, never in production) the records
 * come from in-memory tables set through POST /api/dev/fake-dns; otherwise
 * from the system resolver, 5 s at most. A name with no records (NXDOMAIN,
 * NODATA) is an empty list, not an error. `strict` (the periodic re-check,
 * services/domainRecheck.ts): only those authoritative "no records" answers
 * are an empty list; a resolver failure (SERVFAIL, NOTIMP, refused, timeout)
 * throws, so it is never read as "the record is gone".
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


export interface DnsOpts { strict?: boolean }

async function limited<T>(lookup: Promise<T[]>, opts: DnsOpts = {}): Promise<T[]> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<T[]>((_, reject) => { timer = setTimeout(() => reject(new Error('DNS lookup timed out')), 5000); });
  try {
    return await Promise.race([lookup, timeout]);
  } catch (e) {
    if (noRecordsCode((e as { code?: string }).code, opts.strict === true)) return [];
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Test only (fake DNS): names whose lookups fail like a SERVFAIL, so checks can drive the resolver-error path. */
const fakeFail = new Set<string>();
export function setFakeDnsFailure(name: string, on: boolean): void {
  if (on) fakeFail.add(name.toLowerCase()); else fakeFail.delete(name.toLowerCase());
}
function fakeLookup<T>(name: string, answer: T[], opts: DnsOpts): T[] {
  if (!fakeFail.has(name.toLowerCase())) return answer;
  if (noRecordsCode('ESERVFAIL', opts.strict === true)) return [];
  throw Object.assign(new Error('queryTxt ESERVFAIL'), { code: 'ESERVFAIL' });
}

export async function resolveTxt(name: string, opts: DnsOpts = {}): Promise<string[][]> {
  if (env.SSO_FAKE_DNS) return fakeLookup(name, fake.get(name.toLowerCase()) ?? [], opts);
  return limited(dnsPromises.resolveTxt(name), opts);
}

export async function resolveCname(name: string, opts: DnsOpts = {}): Promise<string[]> {
  if (env.SSO_FAKE_DNS) { const v = fakeCname.get(name.toLowerCase()); return fakeLookup(name, v ? [v] : [], opts); }
  return limited(dnsPromises.resolveCname(name), opts);
}
