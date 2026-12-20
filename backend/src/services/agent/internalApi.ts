import { env } from '../../config/env';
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

export const internalBaseUrl = (): string => (env.AGENT_INTERNAL_API_URL || `http://127.0.0.1:${env.PORT}`).replace(/\/+$/, '');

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
      const res = await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${await token()}`,
          'user-agent': 'Cue agent',
          ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(o.idempotencyKey ? { 'idempotency-key': o.idempotencyKey } : {}),
          ...(opts.forwardedFor ? { 'x-forwarded-for': opts.forwardedFor } : {}),
        },
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
        redirect: 'manual',
        signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
      });
      const body: unknown = await res.json().catch(() => ({}));
      return { status: res.status, body: body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {} };
    },
  };
}
