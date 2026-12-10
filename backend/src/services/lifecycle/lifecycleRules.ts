/**
 * Lifecycle email rules, pure (no database, no env), so
 * __checks__/lifecycle-rules.check.ts runs them alone. Notion's onboarding
 * pattern: few emails, each with one action, sent because of what the person
 * has NOT done yet, and never again once they have. Every kind is sent at
 * most once per key (`once`, a month for usage, a week for the digest); the
 * scheduler claims (user, kind, key) before sending (services/lifecycle/send.ts).
 *
 * Windows keep old accounts out: the activation emails only reach accounts
 * made in the last weeks, and win-back only reaches accounts whose activity
 * Cue has recorded (User.lastActiveAt), so turning this on never mails every
 * existing account at once.
 */

export const LIFECYCLE_TOPICS = ['tips', 'digest', 'usage'] as const;
export type LifecycleTopic = (typeof LIFECYCLE_TOPICS)[number];
export const isLifecycleTopic = (v: unknown): v is LifecycleTopic => typeof v === 'string' && (LIFECYCLE_TOPICS as readonly string[]).includes(v);

export const LIFECYCLE_KINDS = ['welcome', 'first_show', 'first_clips', 'invite_guest', 'usage_near', 'usage_reached', 'digest', 'winback'] as const;
export type LifecycleKind = (typeof LIFECYCLE_KINDS)[number];

/** Which switch in Settings > Notifications (and which unsubscribe link) stops each kind. */
export const TOPIC_OF: Record<LifecycleKind, LifecycleTopic> = {
  welcome: 'tips', first_show: 'tips', first_clips: 'tips', invite_guest: 'tips', winback: 'tips',
  usage_near: 'usage', usage_reached: 'usage', digest: 'digest',
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const WINDOWS = {
  welcomeMaxAge: 7 * DAY,
  firstShowMinAge: DAY,
  firstShowMaxAge: 7 * DAY,
  firstClipsMaxAge: 60 * DAY,
  /** A first clip older than this is not news any more. */
  firstClipsFresh: 14 * DAY,
  inviteMinAge: 3 * DAY,
  inviteMaxAge: 30 * DAY,
  winbackAfter: 30 * DAY,
  /** Win-back is for people who drifted, not for accounts gone a year. */
  winbackBefore: 90 * DAY,
} as const;

export interface Person {
  createdAt: Date;
  /** Guests and unverified addresses get no lifecycle mail. */
  canMail: boolean;
  topicsOff: readonly string[];
}

export interface Due { kind: LifecycleKind; key: string }

const age = (p: Person, now: Date) => now.getTime() - p.createdAt.getTime();
export const wants = (p: Person, kind: LifecycleKind): boolean => p.canMail && !p.topicsOff.includes(TOPIC_OF[kind]);

export interface ActivationFacts {
  /** A take recorded or a file added. */
  take: boolean;
  /** Any session made (booked or recorded). */
  session: boolean;
  /** When the first clip (idea or made) appeared. */
  firstClipAt?: Date;
  /** Someone was invited to a session, or a guest came in. */
  guest: boolean;
}

/** Welcome, "record your first show", "your first clips are ready", "invite a guest". */
export function activationDue(p: Person, f: ActivationFacts, now: Date): Due[] {
  const a = age(p, now);
  const out: Due[] = [];
  const add = (kind: LifecycleKind, when: boolean) => { if (when && wants(p, kind)) out.push({ kind, key: 'once' }); };
  add('welcome', a < WINDOWS.welcomeMaxAge);
  add('first_show', a >= WINDOWS.firstShowMinAge && a < WINDOWS.firstShowMaxAge && !f.take && !f.session);
  add('first_clips', a < WINDOWS.firstClipsMaxAge && Boolean(f.firstClipAt) && now.getTime() - (f.firstClipAt?.getTime() ?? 0) < WINDOWS.firstClipsFresh);
  add('invite_guest', a >= WINDOWS.inviteMinAge && a < WINDOWS.inviteMaxAge && f.take && !f.guest);
  return out;
}

export interface Meter { name: string; used: number; limit: number }

export const share = (m: Meter): number => (m.limit > 0 ? m.used / m.limit : 0);

/** Near (80%) or at (100%) a plan limit this month: one email per threshold per month, the higher one wins. */
export function usageDue(p: Person, meters: readonly Meter[], period: string): Due[] {
  const top = Math.max(0, ...meters.map(share));
  if (top >= 1 && wants(p, 'usage_reached')) return [{ kind: 'usage_reached', key: period }];
  if (top >= 0.8 && top < 1 && wants(p, 'usage_near')) return [{ kind: 'usage_near', key: period }];
  return [];
}

export interface DigestNumbers { clips: number; posts: number; views: number }

export const hasNews = (d: DigestNumbers): boolean => d.clips > 0 || d.posts > 0;

/** The weekly digest, skipped when there is nothing to report. */
export function digestDue(p: Person, d: DigestNumbers, week: string): Due[] {
  return hasNews(d) && wants(p, 'digest') ? [{ kind: 'digest', key: week }] : [];
}

/** 30 days without opening Cue: once, ever. */
export function winbackDue(p: Person, lastActiveAt: Date | undefined, now: Date): Due[] {
  if (!lastActiveAt) return [];
  const idle = now.getTime() - lastActiveAt.getTime();
  return idle >= WINDOWS.winbackAfter && idle < WINDOWS.winbackBefore && wants(p, 'winback') ? [{ kind: 'winback', key: 'once' }] : [];
}

/** ISO week id (2026-W49) of a date, UTC. The digest for a week is keyed by that week. */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / DAY + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Monday 00:00 UTC of the week before `now`'s week, and the Monday after it: the digest's range. */
export function lastWeek(now: Date): { from: Date; to: Date; key: string } {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  const to = new Date(t.getTime() - (dow - 1) * DAY);
  const from = new Date(to.getTime() - 7 * DAY);
  return { from, to, key: isoWeek(from) };
}

/** When a renewal or trial reminder is due: 7 days ahead for yearly plans, 3 for monthly and for trials. */
export const RENEWAL_LEAD_DAYS = { year: 7, month: 3, trial: 3 } as const;

export function renewalDue(end: Date | undefined, leadDays: number, now: Date): boolean {
  if (!end) return false;
  const left = end.getTime() - now.getTime();
  // A reminder only makes sense before the charge; inside the last hour it is too late to act on.
  return left > HOUR && left <= leadDays * DAY;
}
