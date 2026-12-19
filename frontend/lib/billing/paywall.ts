/**
 * One upgrade path for every refused action. A 402 from the API (the trial
 * ended and the account is read-only, a feature only a higher plan has, or a
 * month's hours used up) becomes one window event, PAYWALL_EVENT, that the
 * single UpgradeDialog (components/tape/billing/UpgradeDialog.tsx, mounted in
 * the dashboard shell) answers with the server's own sentence and
 * "Choose a plan". So a gated button is never dead, whichever screen sent it.
 *
 * Raised from lib/api.ts for every request it makes, and from the fetch watch
 * below for the screens that call fetch themselves. Only actions people take
 * (not GET loads) raise it, and the same message twice within a few seconds
 * raises it once. `paywallOf` is pure (lib/billing/__checks__/access-view.check.mjs).
 */

export const PAYWALL_EVENT = 'cue:upgrade-needed';

export type PaywallKind = 'read-only' | 'plan-feature' | 'limit';

export interface Paywall {
  kind: PaywallKind;
  message: string;
  action?: string;
  feature?: string;
}

const FALLBACK: Record<PaywallKind, string> = {
  'read-only': 'Your trial has ended, so this is paused. Choose a plan to carry on. Everything you made is still here to watch and download.',
  'plan-feature': 'This is part of a higher plan. Choose a plan to turn it on.',
  limit: 'You have used what your plan includes for now. Choose a plan with more to carry on.',
};

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** The refusal in a 402 body, or null when the response is not one. */
export function paywallOf(status: number, body: unknown): Paywall | null {
  if (status !== 402 || !body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const code = str(b.code);
  const kind: PaywallKind = code === 'read-only' ? 'read-only' : code === 'plan-feature' ? 'plan-feature' : 'limit';
  return { kind, message: str(b.message) ?? str(b.error) ?? FALLBACK[kind], action: str(b.action), feature: str(b.feature) };
}

let last: { message: string; at: number } | null = null;

/** Raises the upgrade dialog (once for the same refusal within 3 s). */
export function emitPaywall(p: Paywall): void {
  if (typeof window === 'undefined') return;
  const at = Date.now();
  if (last && last.message === p.message && at - last.at < 3000) return;
  last = { message: p.message, at };
  window.dispatchEvent(new CustomEvent<Paywall>(PAYWALL_EVENT, { detail: p }));
}

const isAction = (method: string | undefined): boolean => Boolean(method && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD');

/** For lib/api.ts and any other caller holding a parsed body: raises the dialog when it is a refusal of an action. */
export function notePaywall(method: string | undefined, status: number, body: unknown): void {
  if (!isAction(method)) return;
  const p = paywallOf(status, body);
  if (p) emitPaywall(p);
}

function methodOf(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method;
  return typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET';
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * Watches fetch for 402s from the API (`apiBase`) on actions, for screens that
 * call fetch directly. Returns the undo. Reads a clone, so the caller still
 * gets the whole response.
 */
export function watchFetchForPaywall(apiBase: string): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const original = window.fetch;
  const watched: typeof fetch = async (input, init) => {
    const res = await original(input, init);
    if (res.status === 402 && isAction(methodOf(input, init)) && urlOf(input).startsWith(apiBase)) {
      void res.clone().json().then((body: unknown) => notePaywall('POST', 402, body), () => undefined);
    }
    return res;
  };
  window.fetch = watched;
  return () => { if (window.fetch === watched) window.fetch = original; };
}

/**
 * Thrown by fetch helpers for a 402, so the screen that pressed the button
 * stays quiet (no red "could not" toast) while the upgrade dialog explains.
 */
export class PaywallError extends Error {}

export const isPaywallError = (e: unknown): e is PaywallError => e instanceof PaywallError;
