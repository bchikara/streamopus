import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import type { LookupFunction } from 'node:net';
import { BlockedAddress, blockedReason, resolvePublic, type LookupAll, type Resolved } from './ssrfGuard';
import { judgeStart } from './sniff';

/**
 * Downloads a file from a link for an import, safely:
 * - every hop (the link and each redirect, at most 5) must be http(s) on port
 *   80/443 with no user name, and resolve only to public addresses (ssrfGuard);
 * - the connection goes to the address checked, never a second DNS answer
 *   (the socket's lookup is pinned), so DNS rebinding cannot move it inside;
 * - timeouts for the answer, for silence mid-download and for the whole file;
 * - a size cap, from Content-Length up front and from the bytes as they come;
 * - the first bytes are judged before the rest is fetched (sniff.ts).
 * `allowPrivate` (env URL_IMPORT_ALLOW_PRIVATE, never in production) lifts the
 * address and port rules for local tests only.
 */

export type ImportErrorCode = 'blocked' | 'http' | 'timeout' | 'too-large' | 'not-media' | 'network' | 'redirects' | 'cancelled';

export class ImportError extends Error {
  /** `status`: the HTTP status when code is 'http'. */
  constructor(message: string, readonly code: ImportErrorCode, readonly status?: number) { super(message); }
}

export interface FetchPolicy {
  lookup: LookupAll;
  /** Why an address may not be reached (ssrfGuard blockedReason), null when it may. */
  blocked: (ip: string) => string | null;
  /** Ports a hop may use. */
  ports: number[] | 'any';
  maxRedirects: number;
  /** Until the answer's headers arrive, per hop. */
  answerTimeoutMs: number;
  /** Longest silence while the body is coming. */
  idleTimeoutMs: number;
  /** The whole download. */
  totalTimeoutMs: number;
  maxBytes: number;
  /** Hosts a hop may go to (Google Drive or Dropbox imports stay on their own hosts); absent = any public host. */
  allowHost?: (host: string) => boolean;
  /** The Authorization header for a hop's host, or null; only the Drive API host ever gets the Google token. */
  authFor?: (host: string) => string | null;
}

export const systemLookup: LookupAll = async (host) => {
  const found = await dns.promises.lookup(host, { all: true, verbatim: true });
  return found.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
};

export const defaultPolicy = (maxBytes: number, allowPrivate: boolean): FetchPolicy => ({
  lookup: systemLookup, blocked: allowPrivate ? () => null : blockedReason, ports: allowPrivate ? 'any' : [80, 443], maxRedirects: 5, answerTimeoutMs: 20_000, idleTimeoutMs: 60_000, totalTimeoutMs: 2 * 3600_000, maxBytes,
});

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(n >= 1024 ** 3 ? 1 : 2)} GB`;

/** The hop's URL is allowed (scheme, credentials, port); throws in plain words when not. */
export function checkHop(u: URL, ports: FetchPolicy['ports'], allowHost?: FetchPolicy['allowHost']): void {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ImportError('The link sent Cue to an address that is not a web link.', 'blocked');
  if (u.username || u.password) throw new ImportError('Links with a user name or password in them cannot be imported.', 'blocked');
  const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
  if (ports !== 'any' && !ports.includes(port)) throw new ImportError('Only links on the standard web ports (80 and 443) can be imported.', 'blocked');
  if (allowHost && !allowHost(u.hostname)) throw new ImportError('The file moved to an address outside Google Drive or Dropbox, so Cue stopped.', 'blocked');
}

/** One request to a pinned address; resolves with the answer's head. */
function requestPinned(u: URL, at: Resolved, policy: FetchPolicy, signal: AbortSignal): Promise<IncomingMessage> {
  const pinned: LookupFunction = (_host, opts, cb) => {
    if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: Array<{ address: string; family: number }>) => void)(null, [{ address: at.address, family: at.family }]);
    else cb(null, at.address, at.family);
  };
  const lib = u.protocol === 'https:' ? https : http;
  const auth = policy.authFor?.(u.hostname);
  return new Promise((resolve, reject) => {
    const req = lib.request(u, {
      method: 'GET', lookup: pinned, signal, agent: false,
      headers: { 'User-Agent': 'CueImporter/1.0 (+file import)', Accept: 'video/*,audio/*,application/octet-stream;q=0.9,*/*;q=0.5', 'Accept-Encoding': 'identity', ...(auth ? { Authorization: auth } : {}) },
    });
    const timer = setTimeout(() => req.destroy(new ImportError('The link did not answer in time.', 'timeout')), policy.answerTimeoutMs);
    req.on('response', (res) => { clearTimeout(timer); resolve(res); });
    req.on('error', (e) => { clearTimeout(timer); reject(e instanceof ImportError ? e : new ImportError('Cue could not reach that link.', 'network')); });
    req.end();
  });
}

/** Follows the link through its redirects, each hop checked again; resolves with the file's answer. */
export async function openSafe(start: string, policy: FetchPolicy, signal: AbortSignal): Promise<{ res: IncomingMessage; url: URL }> {
  let u = new URL(start);
  for (let hop = 0; hop <= policy.maxRedirects; hop++) {
    checkHop(u, policy.ports, policy.allowHost);
    let at: Resolved;
    try {
      at = await resolvePublic(u.hostname, policy.lookup, policy.blocked);
    } catch (e) {
      if (e instanceof BlockedAddress) throw new ImportError(e.reason === 'no address' ? 'Cue could not find that address.' : 'That link points to a private or local address, which cannot be imported.', 'blocked');
      throw new ImportError('Cue could not find that address.', 'network');
    }
    const res = await requestPinned(u, at, policy, signal);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      u = new URL(res.headers.location, u);
      continue;
    }
    if (status < 200 || status >= 300) {
      res.resume();
      const why = status === 401 || status === 403 ? 'The file is private. Share it with anyone who has the link, or download it and add it here.' : status === 404 || status === 410 ? 'Nothing was found at that link.' : `The link answered with an error (${status}).`;
      throw new ImportError(why, 'http', status);
    }
    return { res, url: u };
  }
  throw new ImportError('The link redirected too many times.', 'redirects');
}

/** Saves the answer's body to `file`, judging its first bytes and keeping to the size cap and timeouts; resolves with the byte count. */
export function saveBody(res: IncomingMessage, file: string, policy: FetchPolicy, onBytes: (bytes: number, total: number | null) => void, signal?: AbortSignal): Promise<number> {
  const declared = Number(res.headers['content-length']);
  const total = Number.isFinite(declared) && declared > 0 ? declared : null;
  if (total !== null && total > policy.maxBytes) { res.destroy(); return Promise.reject(new ImportError(`That file is ${gb(total)}; imports from a link can be up to ${gb(policy.maxBytes)} on your plan.`, 'too-large')); }
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file);
    let bytes = 0;
    let judged = false;
    let done = false;
    const finish = (e?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(whole); clearTimeout(idle);
      signal?.removeEventListener('abort', cancel);
      if (e) { res.destroy(); out.destroy(); reject(e); } else resolve(bytes);
    };
    const cancel = () => finish(new ImportError('The import was cancelled.', 'cancelled'));
    if (signal?.aborted) { setImmediate(cancel); } else signal?.addEventListener('abort', cancel, { once: true });
    const whole = setTimeout(() => finish(new ImportError('The download took too long.', 'timeout')), policy.totalTimeoutMs);
    let idle = setTimeout(() => finish(new ImportError('The download stopped. Try again.', 'timeout')), policy.idleTimeoutMs);
    res.on('data', (chunk: Buffer) => {
      clearTimeout(idle);
      idle = setTimeout(() => finish(new ImportError('The download stopped. Try again.', 'timeout')), policy.idleTimeoutMs);
      if (!judged) {
        judged = true;
        const why = judgeStart(res.headers['content-type'], chunk.subarray(0, 512));
        if (why) { finish(new ImportError(why, 'not-media')); return; }
      }
      bytes += chunk.length;
      if (bytes > policy.maxBytes) { finish(new ImportError(`That file is larger than the ${gb(policy.maxBytes)} imports from a link can be on your plan.`, 'too-large')); return; }
      if (!out.write(chunk)) { res.pause(); out.once('drain', () => res.resume()); }
      onBytes(bytes, total);
    });
    res.on('end', () => { if (!done) out.end(() => finish()); });
    res.on('error', () => finish(new ImportError('The download stopped. Try again.', 'network')));
    out.on('error', () => finish(new ImportError('The file could not be saved on the server.', 'network')));
  });
}
