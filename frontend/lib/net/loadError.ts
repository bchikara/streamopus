import { api, type ApiResponse } from '@/lib/api';

/**
 * Why a load failed, in the terms the screen needs: no answer from Cue
 * (offline), Cue answered with a fault (server), it took too long (timeout),
 * the thing is gone (missing), not yours (denied), or the sign-in ended
 * (signed-out, handled app-wide by lib/auth/session).
 */
export type LoadFailure = 'offline' | 'server' | 'timeout' | 'missing' | 'denied' | 'signed-out';

export class LoadError extends Error {
  readonly kind: LoadFailure;
  readonly status: number;
  constructor(kind: LoadFailure, status = 0, message?: string) {
    super(message ?? kind);
    this.name = 'LoadError';
    this.kind = kind;
    this.status = status;
  }
}

export function kindOfStatus(status: number | undefined): LoadFailure {
  if (!status) return 'offline';
  if (status === 401) return 'signed-out';
  if (status === 403) return 'denied';
  if (status === 404 || status === 410) return 'missing';
  if (status === 408) return 'timeout';
  return 'server';
}

/** A failed ApiClient reply as a LoadError (status 0 means the request got no answer). */
export function failureOf(r: ApiResponse<unknown>): LoadError {
  if (r.success !== false) return new LoadError('server', 200, 'Unexpected reply');
  return new LoadError(kindOfStatus(r.status), r.status ?? 0, r.message);
}

/** A failed reply known only by its HTTP status (0 = no answer), for API helpers that return { ok, status }. */
export function failureOfStatus(status: number, message?: string): LoadError {
  return new LoadError(kindOfStatus(status), status, message);
}

/** Any thrown value as a LoadError; a TypeError from fetch means no answer. */
export function asLoadError(e: unknown): LoadError {
  if (e instanceof LoadError) return e;
  if (e instanceof TypeError) return new LoadError('offline');
  if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) return new LoadError('timeout');
  return new LoadError('server', 0, e instanceof Error ? e.message : undefined);
}

/**
 * GET through the shared client and pick the part the screen needs. Throws a
 * LoadError when the request failed or the reply lacks what `pick` wants.
 */
export async function getData<T>(path: string, pick: (body: Record<string, unknown>) => T | undefined | null): Promise<T> {
  const r = await api.get<unknown>(path);
  const body = r as unknown as Record<string, unknown>;
  if (r.success === false) throw failureOf(r);
  const value = pick(body);
  if (value === undefined || value === null) throw new LoadError('server', 200, 'Unexpected reply');
  return value;
}

/** For hand-rolled fetch(): a non-OK Response as a LoadError. */
export function failureOfResponse(res: Response): LoadError {
  return new LoadError(kindOfStatus(res.status), res.status);
}
