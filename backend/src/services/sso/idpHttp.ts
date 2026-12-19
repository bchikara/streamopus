import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { BlockedAddress, blockedReason, resolvePublic, type Resolved } from '../urlImport/ssrfGuard';
import { systemLookup } from '../urlImport/safeFetch';

/**
 * The only way Cue talks to a workspace's identity provider (discovery,
 * keys, token exchange). The issuer is typed by a workspace owner, so every
 * call is treated like a webhook address (services/webhooks/deliver.ts):
 * https on 443 only, every address the name resolves to must be public, the
 * connection is pinned to the checked address (no DNS rebinding), redirects
 * are never followed, 10 s, 256 KB of answer at most.
 *
 * Checks and the in-process fake provider swap the transport
 * (`setIdpTransport`); production always uses the network one.
 */

export interface IdpRequest { method: 'GET' | 'POST'; url: string; headers?: Record<string, string>; body?: string }
export interface IdpAnswer { status: number; json: unknown; text?: string }
export type IdpTransport = (r: IdpRequest) => Promise<IdpAnswer>;

export class IdpError extends Error {
  constructor(message: string, readonly code: 'unreachable' | 'blocked' | 'bad-answer' = 'unreachable') { super(message); }
}

const MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 10_000;

async function checkedTarget(raw: string): Promise<{ url: URL; at: Resolved }> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new IdpError('The provider gave an address that is not valid.', 'bad-answer'); }
  if (url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || url.password) throw new IdpError('The provider must be reached over https.', 'blocked');
  try {
    return { url, at: await resolvePublic(url.hostname, systemLookup, blockedReason) };
  } catch (e) {
    if (e instanceof BlockedAddress && e.reason !== 'no address') throw new IdpError('That provider address points to a private or local network.', 'blocked');
    throw new IdpError('The provider\'s address could not be found.');
  }
}

const networkTransport: IdpTransport = async (r) => {
  const { url, at } = await checkedTarget(r.url);
  const pinned: LookupFunction = (_host, opts, cb) => {
    if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: Array<{ address: string; family: number }>) => void)(null, [{ address: at.address, family: at.family }]);
    else cb(null, at.address, at.family);
  };
  return new Promise<IdpAnswer>((resolve, reject) => {
    const req = https.request(url, {
      method: r.method, lookup: pinned, agent: false,
      headers: { Accept: 'application/json', 'User-Agent': 'Cue-SSO/1.0', ...(r.body ? { 'Content-Length': String(Buffer.byteLength(r.body)) } : {}), ...r.headers },
    });
    const timer = setTimeout(() => req.destroy(new IdpError('The provider did not answer in time.')), TIMEOUT_MS);
    req.on('response', (res) => {
      const parts: Buffer[] = []; let size = 0;
      res.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BYTES) { res.destroy(); reject(new IdpError('The provider sent too much.', 'bad-answer')); } else parts.push(c); });
      res.on('end', () => {
        clearTimeout(timer);
        const text = Buffer.concat(parts).toString('utf8');
        let json: unknown = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode ?? 0, json, text });
      });
    });
    req.on('error', (e) => { clearTimeout(timer); reject(e instanceof IdpError ? e : new IdpError('Cue could not reach the provider.')); });
    req.end(r.body);
  });
};

let transport: IdpTransport = networkTransport;
/** Routes calls for an issuer prefix elsewhere (the in-process fakes, OIDC and SAML); everything else stays on the network. */
const locals = new Map<string, IdpTransport>();

export function setLocalIdp(prefix: string, handle: IdpTransport): void { locals.set(prefix, handle); }
/** Checks only: replace the network transport. */
export function setIdpTransport(t: IdpTransport | null): void { transport = t ?? networkTransport; }

export function idpCall(r: IdpRequest): Promise<IdpAnswer> {
  for (const [prefix, handle] of locals) if (r.url.startsWith(`${prefix}/`)) return handle(r);
  return transport(r);
}
