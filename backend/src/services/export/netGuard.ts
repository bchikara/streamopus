import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import type { LookupFunction } from 'net';

/**
 * Every request the export's headless browser makes is answered from here:
 * the browser itself has no network (overlayBrowser.ts points it at a proxy
 * that does not exist). A web page or image an edit names gets the scene
 * sanitizer's rule (https only) plus one more: it must not reach an address
 * inside the network. The address is checked when the connection is opened,
 * from the very answer used to connect, so a name that resolves to a public
 * address for a check and a private one a moment later gets nowhere. Every
 * redirect is checked again.
 */

/** An address inside the network (loopback, private, link-local, carrier NAT, multicast, IPv6 local or mapped). */
export function privateAddress(address: string): boolean {
  if (net.isIPv6(address)) {
    const a = address.toLowerCase();
    return a === '::1' || a === '::' || a.startsWith('fc') || a.startsWith('fd') || a.startsWith('fe80') || a.startsWith('::ffff:');
  }
  const [a, b] = address.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224 || (a === 100 && b >= 64 && b <= 127);
}

export interface Fetched { status: number; headers: Record<string, string>; body: Buffer }
export interface FetchRule {
  /** Trusted origin of Cue itself (the layer page): private addresses and a local certificate are fine. */
  trusted?: boolean;
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer | null;
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export class Blocked extends Error {
  constructor(reason: string) { super(reason); this.name = 'Blocked'; }
}

/** Resolves a name and refuses it when any address it has is inside the network. */
const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true }, (error, addresses) => {
    if (error) { callback(error, '', 4); return; }
    if (addresses.length === 0 || addresses.some((a) => privateAddress(a.address))) { callback(new Blocked(`address not allowed: ${hostname}`), '', 4); return; }
    if ((options as { all?: boolean }).all) (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};

const DROP = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie', 'keep-alive', 'alt-svc', 'strict-transport-security']);

function headersOf(res: http.IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(res.headers)) if (v !== undefined && !DROP.has(k)) out[k] = Array.isArray(v) ? v.join(', ') : v;
  return out;
}

function once(url: URL, rule: FetchRule): Promise<{ res: http.IncomingMessage; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    const lib = url.protocol === 'http:' ? http : https;
    const req = lib.request(url, {
      method: rule.method ?? 'GET',
      headers: { ...(rule.headers ?? {}), 'accept-encoding': 'identity' },
      ...(rule.trusted ? {} : { lookup: guardedLookup }),
      ...(url.protocol === 'https:' ? { rejectUnauthorized: !(rule.trusted && local) } : {}),
      signal: rule.signal,
      timeout: rule.timeoutMs,
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > rule.maxBytes) { req.destroy(new Blocked('too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ res, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    req.end(rule.body ?? undefined);
  });
}

/** May the browser load this address at all? Cue's own pages, or https outside the network. */
export function allowedUrl(raw: string, trusted: boolean): URL {
  const url = new URL(raw);
  if (!trusted && url.protocol !== 'https:') throw new Blocked('only https');
  if (!trusted && (url.username || url.password)) throw new Blocked('credentials in address');
  if (!trusted && net.isIP(url.hostname.replace(/^\[|\]$/g, '')) && privateAddress(url.hostname.replace(/^\[|\]$/g, ''))) throw new Blocked('address not allowed');
  if (!trusted && /^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(url.hostname)) throw new Blocked('address not allowed');
  return url;
}

/** Fetches an address under the rules above, following up to four redirects, each checked again. */
export async function guardedFetch(raw: string, rule: FetchRule): Promise<Fetched> {
  let url = allowedUrl(raw, Boolean(rule.trusted));
  for (let hop = 0; hop < 5; hop++) {
    const { res, body } = await once(url, rule);
    const status = res.statusCode ?? 502;
    const next = res.headers.location;
    if (status >= 300 && status < 400 && next) {
      url = allowedUrl(new URL(next, url).toString(), Boolean(rule.trusted) && new URL(next, url).origin === url.origin);
      rule = { ...rule, method: 'GET', body: null };
      continue;
    }
    return { status, headers: headersOf(res), body };
  }
  throw new Blocked('too many redirects');
}
