import { PUBLISH_PLATFORMS, asRecord, type PublishPlatform } from '../types';

/**
 * Shared memory of the fake platforms (fakePlatforms.ts): the fault set per
 * platform, the tokens handed out, used sign-in codes, an id counter, and
 * helpers to read a request and write a JSON answer. Nothing here survives a
 * restart; tokens that look like stub tokens are accepted after one, so a
 * server restarted mid-test keeps working.
 */

export type StubFault = 'none' | 'expired' | 'revoked' | 'transient' | 'policy';
export type AuthFault = 'expired' | 'revoked';

interface FaultState { fault: StubFault; left: number }

const faults = new Map<PublishPlatform, FaultState>();
const refreshLife = new Map<PublishPlatform, number>();
const dead = new Set<string>();
const usedCodes = new Set<string>();
const codeScopes = new Map<string, string>();
const resets: Array<() => void> = [];
let seq = 0;

/** A route file registers how to forget its uploads when the stub is reset. */
export const onReset = (fn: () => void): void => { resets.push(fn); };
export const nextNumber = (): number => ++seq;

export function setFault(p: PublishPlatform, fault: StubFault, opts: { count?: number; refreshExpiresInSec?: number } = {}): void {
  faults.set(p, { fault, left: fault === 'transient' ? Math.max(1, opts.count ?? 2) : 0 });
  if (opts.refreshExpiresInSec !== undefined) refreshLife.set(p, opts.refreshExpiresInSec);
}

export function faultTable(): Record<string, { fault: StubFault; left: number }> {
  const out: Record<string, { fault: StubFault; left: number }> = {};
  for (const p of PUBLISH_PLATFORMS) out[p] = { ...(faults.get(p) ?? { fault: 'none', left: 0 }) };
  return out;
}

export function resetAll(): void {
  faults.clear();
  refreshLife.clear();
  dead.clear();
  usedCodes.clear();
  codeScopes.clear();
  seq = 0;
  for (const fn of resets) fn();
}

/** 'expired' or 'revoked' while that fault is set. */
export function authFault(p: PublishPlatform): AuthFault | null {
  const f = faults.get(p)?.fault;
  return f === 'expired' || f === 'revoked' ? f : null;
}

/** A reconnect (new code exchange) ends an expired or revoked fault. */
export function clearAuthFault(p: PublishPlatform): void {
  if (authFault(p)) faults.delete(p);
}

/** The fault a publish-start call answers with; a transient one counts down and then clears. */
export function startFault(p: PublishPlatform): 'transient' | 'policy' | null {
  const s = faults.get(p);
  if (!s) return null;
  if (s.fault === 'policy') return 'policy';
  if (s.fault !== 'transient') return null;
  s.left -= 1;
  if (s.left <= 0) faults.delete(p);
  return 'transient';
}

/** The refresh lifetime the next token issue reports (once), if a check asked for one. */
export function takeRefreshLife(p: PublishPlatform): number | undefined {
  const v = refreshLife.get(p);
  refreshLife.delete(p);
  return v;
}

export const mint = (p: PublishPlatform, kind: string): string => `stub-${p}-${kind}-${nextNumber()}`;

const TOKEN_RE = /^stub-(youtube|tiktok|instagram|facebook|linkedin|x)-[a-z]+-\d+$/;

export function platformOfToken(t: string): PublishPlatform | null {
  const m = TOKEN_RE.exec(t);
  return m ? (m[1] as PublishPlatform) : null;
}

export const tokenOk = (p: PublishPlatform, t: string): boolean => platformOfToken(t) === p && !dead.has(t);
export const kill = (t: string): void => { if (t) dead.add(t); };

export const CODE_PREFIX = 'stub-code-';

/** Takes a sign-in code once; false when it is not a stub code or was already used. */
export function useCode(code: string): boolean {
  if (!code.startsWith(CODE_PREFIX) || usedCodes.has(code)) return false;
  usedCodes.add(code);
  return true;
}

export const rememberScope = (code: string, scope: string): void => { codeScopes.set(code, scope); };
export const scopeOfCode = (code: string): string | undefined => codeScopes.get(code);

export interface Req {
  method: string;
  url: URL;
  path: string;
  headers: Headers;
  text: string;
  bytes: number;
  form: URLSearchParams;
  json: Record<string, unknown>;
  bearer: string;
}

function bodyOf(body: unknown): { text: string; bytes: number } {
  if (typeof body === 'string') return { text: body, bytes: Buffer.byteLength(body) };
  if (body instanceof Uint8Array) return { text: '', bytes: body.byteLength };
  if (body instanceof ArrayBuffer) return { text: '', bytes: body.byteLength };
  if (body instanceof URLSearchParams) { const t = body.toString(); return { text: t, bytes: Buffer.byteLength(t) }; }
  if (body instanceof Blob) return { text: '', bytes: body.size };
  if (body instanceof FormData) {
    let bytes = 0;
    body.forEach((v) => { bytes += typeof v === 'string' ? 0 : v.size; });
    return { text: '', bytes };
  }
  return { text: '', bytes: 0 };
}

function parseJson(text: string): Record<string, unknown> {
  try { return asRecord(JSON.parse(text) as unknown); } catch { return {}; }
}

export function readReq(url: string, init?: RequestInit): Req {
  const u = new URL(url);
  const headers = new Headers(init?.headers);
  const { text, bytes } = bodyOf(init?.body);
  const auth = headers.get('authorization') ?? '';
  const m = /^(?:Bearer|OAuth)\s+(.+)$/i.exec(auth);
  const type = headers.get('content-type') ?? '';
  return {
    method: (init?.method ?? 'GET').toUpperCase(), url: u, path: u.pathname, headers, text, bytes,
    form: type.includes('x-www-form-urlencoded') ? new URLSearchParams(text) : new URLSearchParams(),
    json: type.includes('json') ? parseJson(text) : {},
    bearer: m ? m[1].trim() : '',
  };
}

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  const empty = body === undefined || status === 204 || status === 304;
  return new Response(empty ? null : JSON.stringify(body), { status, headers: { ...(empty ? {} : { 'content-type': 'application/json' }), ...headers } });
}

export const notFound = (req: Req): Response => reply(404, { error: { code: 404, message: `The stub has no ${req.method} ${req.url.host}${req.path}` } });

/**
 * The paid-partnership switches each fake platform received on a publish start
 * (YouTube paidProductPlacementDetails when named in part=, TikTok
 * brand_content_toggle / brand_organic_toggle, Instagram is_paid_partnership),
 * so checks and e2e can read what the platform would show.
 */
export interface StubPartnership { platform: 'youtube' | 'tiktok' | 'instagram'; paidPartnership: boolean; brandOrganic?: boolean }
const partnerships: StubPartnership[] = [];
onReset(() => { partnerships.length = 0; });
export const notePartnership = (p: StubPartnership): void => { partnerships.push(p); };
export const stubPartnerships = (): StubPartnership[] => partnerships.map((p) => ({ ...p }));
