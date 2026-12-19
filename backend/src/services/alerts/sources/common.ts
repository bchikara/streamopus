/**
 * Shared pieces for the platform alert sources (Twitch EventSub, YouTube live
 * chat, Streamlabs socket, StreamElements Astro). Sockets, HTTP and timers
 * are passed in, so every adapter runs in a check against fakes and nothing
 * there reaches a platform.
 */

/** What the host sees per source: one calm word or line, red only for a real failure. */
export type SourceState =
  | 'not-set-up' // the server has no app credentials for it
  | 'not-connected' // the host has not connected it
  | 'off' // connected, switched off by the host
  | 'idle' // connected and on; starts when the stream goes live
  | 'connecting'
  | 'listening'
  | 'retrying' // lost the connection, trying again by itself
  | 'paused-quota' // YouTube: paused to save the daily quota
  | 'reconnect' // the platform refused the token: the host must reconnect it
  | 'error';

export interface SourceStatus { state: SourceState; note?: string }

/** The few WebSocket members the adapters use (Node's global WebSocket has them, and so do the fakes in checks). */
export interface WsLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type WsFactory = (url: string) => WsLike;

export const nodeWs: WsFactory = (url) => new WebSocket(url) as unknown as WsLike;

export interface Timers {
  now: () => number;
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

export const realTimers: Timers = {
  now: () => Date.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => { if (h) clearTimeout(h as NodeJS.Timeout); },
};

/** Wait before reconnect attempt n (0-based): 1 s, 2 s, 4 s ... up to a minute. */
export const backoffMs = (attempt: number): number => Math.min(60_000, 1000 * 2 ** Math.max(0, Math.min(attempt, 6)));

/** A socket message as text (Node gives strings; Buffers and ArrayBuffers are decoded). */
export function textOf(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  return '';
}

export function parseJson(text: string): unknown {
  try { return JSON.parse(text) as unknown; } catch { return null; }
}

export const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
export const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** Resolves after `ms`, or at once when `signal` aborts. */
export function sleep(ms: number, signal: AbortSignal, timers: Timers = realTimers): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(); return; }
    const h = timers.set(() => { signal.removeEventListener('abort', done); resolve(); }, ms);
    function done() { timers.clear(h); resolve(); }
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Thrown by an adapter when the platform refused the token: no retry, the host reconnects. */
export class SourceAuthError extends Error {
  constructor(message: string) { super(message); this.name = 'SourceAuthError'; }
}
