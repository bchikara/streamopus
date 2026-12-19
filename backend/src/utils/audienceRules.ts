/**
 * Large-audience view-only mode for webinars (Zoom Webinars' attendees,
 * StreamYard On-Air, Riverside's audience page): registrants beyond the
 * stage never join the video room. They watch the composed program over HLS
 * and talk back through chat, Q&A, polls and a raised hand; the host can
 * invite one of them to the stage as a named guest. Pure rules; the clock
 * comes from the caller.
 */

export interface AudienceSettings {
  /** Registrants watch Cue's own feed on their watch page (needs AUDIENCE_RTMP_URL + AUDIENCE_HLS_URL). */
  enabled: boolean;
  /** Most people watching at once; the next one waits. */
  capacity: number;
  /** Attendee chat is open. */
  chat: boolean;
}

export const AUDIENCE_DEFAULTS: AudienceSettings = { enabled: true, capacity: 1000, chat: true };

export const AUDIENCE_LIMITS = {
  capacityMin: 1,
  capacityMax: 20_000,
  chatText: 500,
  /** Chat lines a newcomer (and the host's panel) loads. */
  history: 100,
  /** How long a stage invite can be accepted. */
  inviteMs: 15 * 60_000,
  name: 60,
} as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function sanitizeAudienceCapacity(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return AUDIENCE_DEFAULTS.capacity;
  return Math.min(AUDIENCE_LIMITS.capacityMax, Math.max(AUDIENCE_LIMITS.capacityMin, Math.floor(n)));
}

/** The fields of a host's change that are allowed, as a Mongo $set on `audience.*`. */
export function audiencePatch(raw: unknown): Record<string, boolean | number> {
  if (!isObj(raw)) return {};
  const set: Record<string, boolean | number> = {};
  if (typeof raw.enabled === 'boolean') set['audience.enabled'] = raw.enabled;
  if (typeof raw.chat === 'boolean') set['audience.chat'] = raw.chat;
  if ('capacity' in raw) set['audience.capacity'] = sanitizeAudienceCapacity(raw.capacity);
  return set;
}

/** Stored settings with defaults filled in (older webinars have none). */
export function audienceOf(stored: Partial<AudienceSettings> | null | undefined): AudienceSettings {
  return {
    enabled: typeof stored?.enabled === 'boolean' ? stored.enabled : AUDIENCE_DEFAULTS.enabled,
    capacity: typeof stored?.capacity === 'number' && stored.capacity > 0 ? stored.capacity : AUDIENCE_DEFAULTS.capacity,
    chat: typeof stored?.chat === 'boolean' ? stored.chat : AUDIENCE_DEFAULTS.chat,
  };
}

/** One chat line: whitespace folded, control characters out, capped. Null when nothing is left. */
export function cleanChatText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, AUDIENCE_LIMITS.chatText);
  return text.length ? text : null;
}

export function cleanGuestName(raw: unknown, fallback: string): string {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, AUDIENCE_LIMITS.name) : '';
  return name || fallback.slice(0, AUDIENCE_LIMITS.name) || 'Guest';
}

/**
 * May this registrant start watching? Someone already counted (a second tab,
 * a reconnect) always may; anyone else only while there is room.
 */
export function mayAdmit(input: { capacity: number; watching: ReadonlySet<string>; registrantId: string }): boolean {
  if (input.watching.has(input.registrantId)) return true;
  return input.watching.size < input.capacity;
}

/** The id an attendee has in polls and Q&A (never an account id, so it cannot collide with the crew). */
export const attendeeKey = (registrantId: string): string => `reg-${registrantId}`;
export const isAttendeeKey = (key: string): boolean => /^reg-[0-9a-f]{24}$/.test(key);

export type InviteState = 'none' | 'open' | 'used' | 'expired';

export function inviteState(stage: { invitedAt?: Date | number | null; joinedAt?: Date | number | null } | null | undefined, now: number): InviteState {
  if (!stage?.invitedAt) return 'none';
  const at = new Date(stage.invitedAt).getTime();
  if (stage.joinedAt && new Date(stage.joinedAt).getTime() >= at) return 'used';
  return now - at <= AUDIENCE_LIMITS.inviteMs ? 'open' : 'expired';
}

const trimSlash = (s: string): string => s.replace(/\/+$/, '');
const KEY = /^[A-Za-z0-9_-]{16,64}$/;

/** Where the program egress sends the audience feed; null when the server or the key is not set up. */
export function audiencePushUrl(rtmpBase: string, key: string): string | null {
  return rtmpBase && KEY.test(key) ? `${trimSlash(rtmpBase)}/${key}` : null;
}

/** The HLS playlist and the hls.js the same server ships (MediaMTX serves it next to every stream). */
export function audiencePlayer(hlsBase: string, key: string): { src: string; script: string } | null {
  if (!hlsBase || !KEY.test(key)) return null;
  const base = `${trimSlash(hlsBase)}/${key}`;
  return { src: `${base}/index.m3u8`, script: `${base}/hls.min.js` };
}

export interface CanvasTarget { format: 'landscape' | 'portrait' | 'square'; urls: string[] | null; quality?: unknown }

/** Adds the audience feed to the landscape canvas, or a landscape canvas of its own when none goes out. */
export function withAudienceTarget<T extends CanvasTarget>(targets: T[], url: string | null, make: (url: string) => T): T[] {
  if (!url) return targets;
  const i = targets.findIndex((t) => t.format === 'landscape' && Array.isArray(t.urls));
  if (i < 0) return [...targets, make(url)];
  return targets.map((t, k) => (k === i ? { ...t, urls: [...(t.urls ?? []), url] } : t));
}
