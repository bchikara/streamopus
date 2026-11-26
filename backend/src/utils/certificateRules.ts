import { randomBytes } from 'crypto';

/**
 * Attendance certificates for webinar registrants (tracker web-certificates):
 * who counts as attended, how watch heartbeats are credited, the host's
 * certificate design, placeholder filling and the verification code. Pure
 * apart from the code's randomness. Checked by
 * services/__checks__/certificates.check.ts.
 */

/* Heartbeats. */

/** The watch page sends one beat every 30 s while the show plays. */
export const BEAT_SEC = 30;
/** A beat sooner than this after the last credited one is a second tab or a replay of the request: no credit. */
export const MIN_GAP_SEC = 20;
/** A beat later than this starts a new stretch (the laptop slept, the tab was closed): no credit for the gap. */
export const MAX_GAP_SEC = 2 * BEAT_SEC + 15;

export interface BeatCredit {
  /** Seconds to add to the registrant's total. */
  credit: number;
  /** Whether the beat moves the registrant's last-beat time (false for a duplicate). */
  advance: boolean;
}

/**
 * Credit for one beat at `now` (ms) after the last credited beat at `lastAt`.
 * Never more than one beat interval per beat, whatever the client claims, and
 * never past `capSec` in total for that kind of watching.
 */
export function creditBeat(o: { lastAt?: number | null; now: number; totalSec: number; capSec: number }): BeatCredit {
  if (!o.lastAt || o.now <= o.lastAt) return { credit: 0, advance: !o.lastAt };
  const gap = (o.now - o.lastAt) / 1000;
  if (gap < MIN_GAP_SEC) return { credit: 0, advance: false };
  if (gap > MAX_GAP_SEC) return { credit: 0, advance: true };
  const room = Math.max(0, Math.floor(o.capSec) - Math.floor(o.totalSec));
  return { credit: Math.min(BEAT_SEC, Math.round(gap), room), advance: true };
}

/** Live watching is capped at the booked length or how long the show really ran, whichever is longer, plus 15 min. */
export function liveCapSec(o: { slotStart: number; slotEnd: number; liveStartedAt?: number | null; now: number }): number {
  const booked = Math.max(0, o.slotEnd - o.slotStart);
  const ran = o.liveStartedAt ? Math.max(0, o.now - o.liveStartedAt) : 0;
  return Math.floor((Math.max(booked, ran) + 15 * 60000) / 1000);
}

/* Attendance. */

/** Default minimum: 30% of the booked length, at least one minute. */
export const DEFAULT_SHARE = 0.3;

export function defaultMinMinutes(slotMs: number): number {
  return Math.max(1, Math.ceil((Math.max(0, slotMs) / 60000) * DEFAULT_SHARE));
}

export const MAX_MIN_MINUTES = 24 * 60;

/** The host's minimum in minutes; null means the default share of the booked length. */
export const sanitizeMinMinutes = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(MAX_MIN_MINUTES, Math.floor(v)) : null;

export interface Attendance { attended: boolean; minutes: number; liveMinutes: number; replayMinutes: number; via: 'live' | 'replay' | null }

/**
 * Attended when the live watching reaches the minimum, or, when the host lets
 * the replay count, live plus replay together reach it.
 */
export function attendanceOf(o: { liveSec: number; replaySec: number; minMinutes: number; replayCounts: boolean }): Attendance {
  const need = Math.max(1, o.minMinutes) * 60;
  const live = Math.max(0, Math.floor(o.liveSec));
  const replay = Math.max(0, Math.floor(o.replaySec));
  const liveMinutes = Math.floor(live / 60);
  const replayMinutes = Math.floor(replay / 60);
  if (live >= need) return { attended: true, minutes: liveMinutes, liveMinutes, replayMinutes, via: 'live' };
  const total = o.replayCounts ? live + replay : live;
  const attended = o.replayCounts && total >= need;
  return { attended, minutes: Math.floor(total / 60), liveMinutes, replayMinutes, via: attended ? 'replay' : null };
}

/* Design. */

export type CertLayout = 'classic' | 'modern';
export type CertPaper = 'a4' | 'letter';

export interface CertificateDesign {
  enabled: boolean;
  /** Minimum minutes watched; null = 30% of the booked length. */
  minMinutes: number | null;
  replayCounts: boolean;
  title: string;
  body: string;
  signName: string;
  signTitle: string;
  /** An image the host uploaded (/api/setups/assets/<file>.png|jpg) or empty. */
  signImage: string;
  layout: CertLayout;
  paper: CertPaper;
  /** Email each attendee the certificate by itself after the show. */
  autoSend: boolean;
}

export const TITLE_MAX = 80;
export const BODY_MAX = 600;
export const SIGN_MAX = 80;

export const DEFAULT_DESIGN: CertificateDesign = {
  enabled: false, minMinutes: null, replayCounts: false,
  title: 'Certificate of Attendance',
  body: 'This certifies that {name} attended {event} on {date}, watching for {duration}.',
  signName: '', signTitle: '', signImage: '', layout: 'classic', paper: 'a4', autoSend: true,
};

/** Own uploaded images only: the PDF never fetches an outside address. */
const OWN_IMAGE = /^\/api\/setups\/assets\/[0-9a-f-]{36}\.(png|jpg)$/;
export const isOwnImage = (v: unknown): v is string => typeof v === 'string' && OWN_IMAGE.test(v);

const line = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : undefined;

/** Body keeps paragraph breaks (up to two in a row) but no other control characters. */
const paragraph = (v: unknown, max: number): string | undefined =>
  typeof v === 'string'
    ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max)
    : undefined;

/** Merges a host's patch onto the current design; refuses only an image that is not their upload. */
export function sanitizeDesign(input: unknown, current: CertificateDesign): CertificateDesign | string {
  const b = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: CertificateDesign = { ...current };
  if (typeof b.enabled === 'boolean') out.enabled = b.enabled;
  if ('minMinutes' in b) out.minMinutes = sanitizeMinMinutes(b.minMinutes);
  if (typeof b.replayCounts === 'boolean') out.replayCounts = b.replayCounts;
  if (typeof b.autoSend === 'boolean') out.autoSend = b.autoSend;
  const title = line(b.title, TITLE_MAX); if (title !== undefined) out.title = title || DEFAULT_DESIGN.title;
  const body = paragraph(b.body, BODY_MAX); if (body !== undefined) out.body = body || DEFAULT_DESIGN.body;
  const signName = line(b.signName, SIGN_MAX); if (signName !== undefined) out.signName = signName;
  const signTitle = line(b.signTitle, SIGN_MAX); if (signTitle !== undefined) out.signTitle = signTitle;
  if ('signImage' in b) {
    if (b.signImage && !isOwnImage(b.signImage)) return 'Upload the signature as a PNG or JPEG.';
    out.signImage = typeof b.signImage === 'string' ? b.signImage : '';
  }
  if (b.layout === 'classic' || b.layout === 'modern') out.layout = b.layout;
  if (b.paper === 'a4' || b.paper === 'letter') out.paper = b.paper;
  return out;
}

/* Placeholders. */

export const PLACEHOLDERS = ['name', 'event', 'date', 'duration'] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];
export type Fill = Record<Placeholder, string>;

/**
 * Replaces {name} {event} {date} {duration} (case-insensitive, spaces inside
 * the braces allowed). Values are cleaned of control characters and of braces,
 * so a registrant named "{event}" cannot pull another value in; unknown
 * placeholders stay as typed. The result is plain text: the PDF writer and the
 * HTML preview each escape it for their own format.
 */
export function fillPlaceholders(template: string, values: Fill): string {
  const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  return template.replace(/\{\s*([a-z]+)\s*\}/gi, (whole, key: string) => {
    const k = key.toLowerCase();
    return (PLACEHOLDERS as readonly string[]).includes(k) ? clean(values[k as Placeholder]) : whole;
  });
}

export function durationText(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} minute${r === 1 ? '' : 's'}`;
  return r ? `${h} h ${r} min` : `${h} hour${h === 1 ? '' : 's'}`;
}

/* Verification code. */

/** Crockford base32 without I, L, O, U: easy to read aloud and type. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_SHAPE = /^CUE-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

/** "CUE-XXXX-XXXX-XXXX": 12 symbols, 60 random bits. */
export function newCertificateCode(bytes: Buffer = randomBytes(8)): string {
  let bits = 0n;
  for (const b of bytes.subarray(0, 8)) bits = (bits << 8n) | BigInt(b);
  let s = '';
  for (let i = 0; i < 12; i++) { s += ALPHABET[Number(bits & 31n)]; bits >>= 5n; }
  return `CUE-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

/**
 * Reads a code as people type it: any case, spaces or missing dashes, and the
 * look-alikes O -> 0, I/L -> 1. Null when it cannot be a code.
 */
export function normalCode(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 40) return null;
  let s = v.toUpperCase().replace(/[\s-]/g, '');
  if (s.startsWith('CUE')) s = s.slice(3);
  s = s.replace(/O/g, '0').replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{12}$/.test(s)) return null;
  return `CUE-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

/** Certificates go once the show is over and no longer streaming. */
export const certificatesDue = (o: { status: string; live: boolean; slotEnd: number; now: number }): boolean =>
  o.status !== 'cancelled' && !o.live && (o.status === 'ended' || o.now >= o.slotEnd + 15 * 60000);
