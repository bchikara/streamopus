import http from 'node:http';
import https from 'node:https';
import { env } from '../../config/env';
import { devTlsFiles } from '../../config/devTls';
import User from '../../models/User';
import { generateAgentToken } from '../../utils/jwt';

/**
 * How an agent tool acts: an HTTP request to Cue's own REST API on the
 * loopback address, signed in as the person with a short agent sign-in
 * (utils/jwt.ts generateAgentToken). The request runs every middleware the
 * person's own click would: sign-in and token version, plan gates
 * (requireActive / requireFeature), rate limiters keyed on the person,
 * fullAccountOnly, role checks in the controllers, and Idempotency-Key on
 * the write routes. A tool never calls services/ directly.
 */

export interface ApiAnswer { status: number; body: Record<string, unknown> }

export interface InternalApi {
  call(method: 'GET' | 'POST', path: string, opts?: { query?: Record<string, string>; body?: unknown; idempotencyKey?: string; signal?: AbortSignal }): Promise<ApiAnswer>;
}

/** The server's own address, with the scheme it really serves (a dev run with USE_HTTPS and certificates is https). */
export const internalBaseUrl = (): string => (env.AGENT_INTERNAL_API_URL || `${devTlsFiles() ? 'https' : 'http'}://127.0.0.1:${env.PORT}`).replace(/\/+$/, '');

/** Loopback addresses only (never a name such as localhost, which resolves elsewhere if hosts or DNS say so). URL.hostname writes ::1 as [::1]. */
const LOOPBACK = new Set(['127.0.0.1', '[::1]', '::1']);

/**
 * One request with node's http/https. Not fetch: the dev server's certificate
 * is local and not in node's trust store, so on the loopback address only the
 * certificate is not checked (nothing else can listen on that socket).
 * Elsewhere it is checked as usual.
 */
function send(url: URL, method: string, headers: Record<string, string>, body: string | undefined, signal: AbortSignal): Promise<ApiAnswer> {
  const secure = url.protocol === 'https:';
  const lib = secure ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(url, { method, headers: { ...headers, ...(body !== undefined ? { 'content-length': String(Buffer.byteLength(body)) } : {}) }, signal, ...(secure && LOOPBACK.has(url.hostname) ? { rejectUnauthorized: false } : {}) }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => {
        let parsed: unknown = {};
        try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { parsed = {}; }
        resolve({ status: res.statusCode ?? 0, body: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {} });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

export interface LoopbackOptions {
  userId: string;
  runId: string;
  baseUrl?: string;
  timeoutMs?: number;
  /** The person's own address as the edge reported it when they started the run, so per-address limits are theirs, not the server's. */
  forwardedFor?: string;
  /** Only for the call an approval makes (confirm.ts): the redeemed approval, put in the sign-in as `agc`. */
  confirmationId?: string;
}

export function loopbackApi(opts: LoopbackOptions): InternalApi {
  const base = opts.baseUrl ?? internalBaseUrl();
  let who: { email: string; tokenVersion?: number } | null = null;
  async function token(): Promise<string> {
    if (!who) {
      const u = await User.findById(opts.userId).select('email tokenVersion').lean<{ email: string; tokenVersion?: number }>();
      if (!u) throw new Error('The account is gone');
      who = u;
    }
    return generateAgentToken({ userId: opts.userId, email: who.email, tokenVersion: who.tokenVersion }, opts.runId, 120, opts.confirmationId);
  }
  return {
    async call(method, path, o = {}) {
      const url = new URL(`${base}${path}`);
      for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, v);
      const timeout = AbortSignal.timeout(opts.timeoutMs ?? 30_000);
      const headers: Record<string, string> = {
        authorization: `Bearer ${await token()}`,
        'user-agent': 'Cue agent',
        ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(o.idempotencyKey ? { 'idempotency-key': o.idempotencyKey } : {}),
        ...(opts.forwardedFor ? { 'x-forwarded-for': opts.forwardedFor } : {}),
      };
      return send(url, method, headers, o.body !== undefined ? JSON.stringify(o.body) : undefined, o.signal ? AbortSignal.any([o.signal, timeout]) : timeout);
    },
  };
}
