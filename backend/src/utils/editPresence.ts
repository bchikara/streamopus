/**
 * What one person's presence in the editor may say (tracker collab-coediting).
 * Pure: the socket handler cleans every message through `cleanPresence` and
 * keeps nothing else. `doing` is a word from a fixed list, never free text,
 * so presence carries only where someone is.
 */
import { MAX_DOING, MAX_SECONDS } from '../socket/editRoomLimits';

export const DOING = ['cuts', 'captions', 'transcript', 'layout', 'titles', 'added', 'transitions', 'sound', 'people', 'media', 'chapters', 'comments', 'versions', 'templates', 'ask', 'chat', 'markers', 'viewing'] as const;
export type Doing = typeof DOING[number];

export interface Presence { at?: number; from?: number; to?: number; doing?: Doing }

const secs = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_SECONDS ? Math.round(v * 1000) / 1000 : undefined);

export function cleanPresence(raw: unknown): Presence {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Presence = {};
  const at = secs(r.at);
  if (at !== undefined) out.at = at;
  const from = secs(r.from), to = secs(r.to);
  if (from !== undefined && to !== undefined && to >= from) { out.from = from; out.to = to; }
  if (typeof r.doing === 'string' && r.doing.length <= MAX_DOING && (DOING as readonly string[]).includes(r.doing)) out.doing = r.doing as Doing;
  return out;
}

export interface Bucket { tokens: number; at: number }

/** A token bucket kept on the socket: ok while the caller stays within `rate` a second, with bursts up to `burst`. */
export function takeToken(bucket: Bucket | undefined, now: number, rate: number, burst: number): { ok: boolean; bucket: Bucket } {
  const b = bucket ?? { tokens: burst, at: now };
  const tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * rate);
  if (tokens < 1) return { ok: false, bucket: { tokens, at: now } };
  return { ok: true, bucket: { tokens: tokens - 1, at: now } };
}
