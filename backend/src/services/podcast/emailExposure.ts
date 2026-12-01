import type { EmailInFeed } from '../../models/Podcast';

/**
 * Whether the owner email is in the public feed right now. Spotify, YouTube,
 * Amazon and Deezer prove a show is yours by emailing a code to the address
 * in the feed (itunes:owner/itunes:email); after that it mostly draws spam, so
 * the owner can show it for a few days while verifying and the feed drops it
 * by itself afterwards (no job: decided each time the feed is made). Pure.
 */

export const EMAIL_DAYS_DEFAULT = 7;
export const EMAIL_DAYS_MAX = 30;
const DAY_MS = 86_400_000;

export interface EmailSettings { ownerEmail?: string; emailInFeed?: EmailInFeed; emailUntil?: Date | null }

export interface EmailState {
  /** Absent in the database means 'always' (how every show worked before). */
  mode: EmailInFeed;
  hasEmail: boolean;
  /** In the feed at this moment. */
  visible: boolean;
  until?: string;
  daysLeft?: number;
}

/** The owner email when the feed should carry it now, else undefined. */
export function feedEmail(p: EmailSettings, now: Date): string | undefined {
  const email = p.ownerEmail?.trim();
  if (!email) return undefined;
  const mode = p.emailInFeed ?? 'always';
  if (mode === 'always') return email;
  if (mode === 'temporary' && p.emailUntil && new Date(p.emailUntil).getTime() > now.getTime()) return email;
  return undefined;
}

/** What the Distribution tab shows about the email. */
export function emailState(p: EmailSettings, now: Date): EmailState {
  const mode = p.emailInFeed ?? 'always';
  const visible = feedEmail(p, now) !== undefined;
  const until = mode === 'temporary' && p.emailUntil ? new Date(p.emailUntil) : undefined;
  return {
    mode, hasEmail: Boolean(p.ownerEmail?.trim()), visible,
    ...(until ? { until: until.toISOString(), daysLeft: Math.max(0, Math.ceil((until.getTime() - now.getTime()) / DAY_MS)) } : {}),
  };
}

/**
 * When the feed last changed because a temporary email ran out (so the feed's
 * Last-Modified moves with it); null when that has not happened.
 */
export function emailHiddenAt(p: EmailSettings, now: Date): Date | null {
  if ((p.emailInFeed ?? 'always') !== 'temporary' || !p.emailUntil) return null;
  const until = new Date(p.emailUntil);
  return until.getTime() <= now.getTime() ? until : null;
}

/** The settings to store for a requested mode; `days` only for 'temporary' (1 to EMAIL_DAYS_MAX). */
export function emailSettingsFor(mode: unknown, days: unknown, now: Date): { emailInFeed: EmailInFeed; emailUntil: Date | null } | string {
  if (mode === 'always' || mode === 'hidden') return { emailInFeed: mode, emailUntil: null };
  if (mode !== 'temporary') return 'Choose always, for a few days, or hidden.';
  const n = days === undefined ? EMAIL_DAYS_DEFAULT : Number(days);
  if (!Number.isInteger(n) || n < 1 || n > EMAIL_DAYS_MAX) return `Choose from 1 to ${EMAIL_DAYS_MAX} days.`;
  return { emailInFeed: 'temporary', emailUntil: new Date(now.getTime() + n * DAY_MS) };
}
