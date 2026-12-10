import { randomBytes } from 'crypto';
import type { CrmVendor } from '../../../utils/crmRules';
import type { Http } from '../types';

/**
 * TEST ONLY (CRM_STUB, never in production): an in-process fake of HubSpot,
 * Salesforce and Mailchimp answering the addresses, methods and reply shapes
 * the adapters use (hubspotApi.ts, salesforceApi.ts, mailchimpApi.ts), so
 * connect, refresh, upsert and failures run with no network. Every contact
 * write is kept (`stubState`) so a test can see what the CRM received.
 *
 * Faults per vendor (`setCrmFault`): 'transient' answers 503 to the next
 * `count` contact writes; 'fatal' refuses contact writes with a 400 until
 * cleared; 'expired' answers 401 to every token call and refuses refresh.
 */

export type CrmFault = 'none' | 'transient' | 'fatal' | 'expired';

interface Contact { id: string; email: string; data: Record<string, unknown>; writes: number }
interface Call { vendor: CrmVendor; method: string; path: string; at: number }

const contacts: Record<CrmVendor, Map<string, Contact>> = { hubspot: new Map(), salesforce: new Map(), mailchimp: new Map() };
const faults: Record<string, { fault: CrmFault; left: number }> = {};
const codes = new Map<string, CrmVendor>();
const revoked = new Set<string>();
const calls: Call[] = [];
let n = 0;

export const STUB_SF_INSTANCE = 'https://cue-stub.my.salesforce.com';
export const STUB_MAILCHIMP_KEY = `${'0'.repeat(31)}1-us1`;
export const STUB_MAILCHIMP_BAD_KEY = `${'0'.repeat(32)}-us1`;
export const STUB_LIST = { id: 'stublist1', name: 'Webinar leads' };

const json = (status: number, body: unknown): Response => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function setCrmFault(vendor: CrmVendor, fault: CrmFault, count = 2): void {
  if (fault === 'none') delete faults[vendor]; else faults[vendor] = { fault, left: count };
}

export function resetCrmStub(): void {
  for (const m of Object.values(contacts)) m.clear();
  for (const k of Object.keys(faults)) delete faults[k];
  codes.clear(); revoked.clear(); calls.length = 0;
}

/** A one-time code the fake sign-in page hands back, accepted once by the vendor's token endpoint. */
export function issueCode(vendor: CrmVendor): string {
  const code = `stub-code-${randomBytes(8).toString('hex')}`;
  codes.set(code, vendor);
  return code;
}

export function stubState(): { contacts: Record<CrmVendor, Array<Omit<Contact, 'data'> & { data: Record<string, unknown> }>>; calls: Call[]; faults: typeof faults } {
  const list = (v: CrmVendor) => Array.from(contacts[v].values()).map((c) => ({ ...c, data: { ...c.data } }));
  return { contacts: { hubspot: list('hubspot'), salesforce: list('salesforce'), mailchimp: list('mailchimp') }, calls: calls.slice(-200), faults: { ...faults } };
}

interface Req { url: URL; method: string; auth: string; body: Record<string, unknown>; form: URLSearchParams }

async function readReq(raw: string, init?: RequestInit): Promise<Req> {
  const url = new URL(raw);
  const headers = new Headers(init?.headers);
  const text = typeof init?.body === 'string' ? init.body : '';
  let body: Record<string, unknown> = {};
  try { body = text && text.startsWith('{') ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { body = {}; }
  return { url, method: (init?.method ?? 'GET').toUpperCase(), auth: headers.get('authorization') ?? '', body, form: new URLSearchParams(text.startsWith('{') ? '' : text) };
}

function tokens(vendor: CrmVendor): Record<string, unknown> {
  n += 1;
  return { access_token: `stub-${vendor}-access-${n}`, refresh_token: `stub-${vendor}-refresh-${n}`, expires_in: 1800, token_type: 'bearer' };
}

function tokenEndpoint(vendor: CrmVendor, r: Req): Response {
  const grant = r.form.get('grant_type');
  if (grant === 'authorization_code') {
    const code = r.form.get('code') ?? '';
    if (codes.get(code) !== vendor) return json(400, { error: 'invalid_grant', error_description: 'unknown code' });
    codes.delete(code);
    if (faults[vendor]?.fault === 'expired') delete faults[vendor];
    const t = tokens(vendor);
    return json(200, vendor === 'salesforce' ? { ...t, instance_url: STUB_SF_INSTANCE, id: 'https://login.salesforce.com/id/00D000000000001AAA/005000000000001AAA' } : t);
  }
  const refresh = r.form.get('refresh_token') ?? '';
  if (grant !== 'refresh_token' || revoked.has(refresh) || faults[vendor]?.fault === 'expired' || !refresh.startsWith(`stub-${vendor}-refresh-`)) {
    return json(400, { error: 'invalid_grant', error_description: 'refresh refused' });
  }
  const t = tokens(vendor);
  return json(200, vendor === 'salesforce' ? { ...t, instance_url: STUB_SF_INSTANCE } : t);
}

/** null = the call may go on; else the answer the fault gives. */
function gate(vendor: CrmVendor, r: Req, write: boolean): Response | null {
  calls.push({ vendor, method: r.method, path: r.url.pathname, at: Date.now() });
  const f = faults[vendor];
  if (f?.fault === 'expired') return json(401, { message: 'token expired' });
  const token = vendor === 'mailchimp' ? Buffer.from(r.auth.replace(/^Basic /, ''), 'base64').toString().split(':')[1] ?? '' : r.auth.replace(/^Bearer /, '');
  const valid = vendor === 'mailchimp' ? token === STUB_MAILCHIMP_KEY : token.startsWith(`stub-${vendor}-access-`) && !revoked.has(token);
  if (!valid) return json(401, { message: 'not authorized' });
  if (!write || !f) return null;
  if (f.fault === 'fatal') return json(400, { message: 'Stub CRM refused this contact', detail: 'Stub CRM refused this contact' });
  if (f.fault === 'transient' && f.left > 0) { f.left -= 1; if (f.left === 0) delete faults[vendor]; return json(503, { message: 'busy' }); }
  return null;
}

function save(vendor: CrmVendor, email: string, data: Record<string, unknown>, id?: string): Contact {
  const key = email.toLowerCase();
  const prev = contacts[vendor].get(key);
  const c: Contact = { id: prev?.id ?? id ?? `${vendor}-${++n}`, email: key, data: { ...(prev?.data ?? {}), ...data }, writes: (prev?.writes ?? 0) + 1 };
  contacts[vendor].set(key, c);
  return c;
}

function hubspotRoute(r: Req): Response {
  const p = r.url.pathname;
  if (p === '/oauth/v1/token') return tokenEndpoint('hubspot', r);
  if (p.startsWith('/oauth/v1/refresh-tokens/') && r.method === 'DELETE') { revoked.add(decodeURIComponent(p.split('/').pop() ?? '')); return json(204, null); }
  if (p.startsWith('/oauth/v1/access-tokens/')) return json(200, { hub_id: 4242, hub_domain: 'cue-stub.hubspot.com', user: 'host@example.test' });
  const write = p === '/crm/v3/objects/contacts/batch/upsert';
  const g = gate('hubspot', r, write);
  if (g) return g;
  if (p === '/crm/v3/properties/contacts/batch/create') return json(201, { results: [] });
  if (!write) return json(404, { message: 'not found' });
  const inputs = Array.isArray(r.body.inputs) ? (r.body.inputs as Array<{ id: string; properties: Record<string, unknown> }>) : [];
  const results = inputs.map((i) => ({ id: save('hubspot', i.id, i.properties).id }));
  return json(200, { status: 'COMPLETE', results });
}

function salesforceRoute(r: Req): Response {
  const p = r.url.pathname;
  if (p === '/services/oauth2/token') return tokenEndpoint('salesforce', r);
  if (p === '/services/oauth2/revoke') { revoked.add(r.form.get('token') ?? ''); return json(200, {}); }
  const g = gate('salesforce', r, r.method !== 'GET');
  if (g) return g;
  if (p.endsWith('/query')) {
    const m = /Email = '((?:[^'\\]|\\.)*)'/.exec(r.url.searchParams.get('q') ?? '');
    const c = m ? contacts.salesforce.get(m[1].replace(/\\(.)/g, '$1').toLowerCase()) : undefined;
    return json(200, { totalSize: c ? 1 : 0, records: c ? [{ Id: c.id }] : [] });
  }
  const lead = /\/sobjects\/Lead(?:\/([\w-]+))?$/.exec(p);
  if (!lead) return json(404, [{ message: 'not found' }]);
  const email = String(r.body.Email ?? '');
  if (lead[1]) {
    const c = Array.from(contacts.salesforce.values()).find((x) => x.id === lead[1]);
    if (!c) return json(404, [{ message: 'entity is deleted' }]);
    save('salesforce', c.email, r.body);
    return json(204, null);
  }
  return json(201, { id: save('salesforce', email, r.body, `00Q${String(++n).padStart(15, '0')}`).id, success: true });
}

function mailchimpRoute(r: Req): Response {
  const p = r.url.pathname.replace(/^\/3\.0/, '');
  const write = r.method === 'PUT' || r.method === 'POST';
  const g = gate('mailchimp', r, write);
  if (g) return g;
  if (p === '/' || p === '') return json(200, { account_id: 'stub-mc-1', account_name: 'Cue Stub Co' });
  if (p === '/lists') return json(200, { lists: [STUB_LIST] });
  const m = /^\/lists\/([\w-]+)\/members\/([0-9a-f]{32})(\/tags)?$/.exec(p);
  if (!m || m[1] !== STUB_LIST.id) return json(404, { detail: 'The requested resource could not be found.' });
  if (m[3]) {
    const c = Array.from(contacts.mailchimp.values()).find((x) => x.id === m[2]);
    if (c) save('mailchimp', c.email, { tags: r.body.tags });
    return json(204, null);
  }
  return json(200, { id: save('mailchimp', String(r.body.email_address ?? ''), r.body, m[2]).id });
}

/** A stand-in for fetch that answers as the three CRMs would. */
export function fakeCrmHttp(): Http {
  return async (raw, init) => {
    const r = await readReq(raw, init);
    const host = r.url.hostname;
    if (host === 'api.hubapi.com') return hubspotRoute(r);
    if (host === 'login.salesforce.com' || host === 'test.salesforce.com' || `https://${host}` === STUB_SF_INSTANCE) return salesforceRoute(r);
    if (/^us\d+\.api\.mailchimp\.com$/.test(host)) return mailchimpRoute(r);
    return json(404, { message: `no stub for ${host}` });
  };
}
