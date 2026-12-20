import type { LlmTransport, TransportRequest, TransportResponse } from './types';

/**
 * The real transport: one POST to the Messages API with fetch. The SDK is
 * not a dependency of this backend, so the request is plain REST. Throws
 * only when no answer arrived (network error or the timeout), which the
 * client treats as retryable.
 */

export const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2026-10-21';

function retryAfter(headers: Headers): number | undefined {
  const raw = headers.get('retry-after');
  if (!raw) return undefined;
  const sec = Number(raw);
  return Number.isFinite(sec) && sec >= 0 ? sec : undefined;
}

export function fetchTransport(apiKey: string): LlmTransport {
  return async (req: TransportRequest): Promise<TransportResponse> => {
    const res = await fetch(MESSAGES_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        ...req.headers,
      },
      body: JSON.stringify(req.body),
      signal: req.signal ? AbortSignal.any([req.signal, AbortSignal.timeout(req.timeoutMs)]) : AbortSignal.timeout(req.timeoutMs),
    });
    const body: unknown = await res.json().catch(() => null);
    return { status: res.status, retryAfterSec: retryAfter(res.headers), body };
  };
}
