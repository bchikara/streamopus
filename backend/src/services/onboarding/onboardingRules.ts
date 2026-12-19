/**
 * First-run onboarding rules: the two answers, what counts as a booked
 * session, and which activation milestones still need writing. Pure: no
 * database, no env, so __checks__/onboarding-rules.check.ts can run it alone.
 */

export const MAKING = ['podcast', 'video', 'live', 'webinar', 'meetings'] as const;
export type Making = (typeof MAKING)[number];
export const COMPANY = ['solo', 'guests'] as const;
export type Company = (typeof COMPANY)[number];

export const ACTIVATION_EVENTS = ['firstTakeAt', 'firstGuestJoinedAt', 'firstExportAt', 'firstLiveAt'] as const;
export type ActivationEvent = (typeof ACTIVATION_EVENTS)[number];
export type Activation = Partial<Record<ActivationEvent, Date>>;

/** What the person has done, read from their own data. */
export interface OnboardingFacts {
  take: boolean;
  guest: boolean;
  edit: boolean;
  clip: boolean;
  live: boolean;
  scheduled: boolean;
  /** Any clip exists, suggested ones included (the automatic results count): the checklist's "Get clips". */
  clips: boolean;
  /** A post went out on a connected platform: the checklist's "Publish one post". */
  posted: boolean;
}

/** One change to the onboarding state, from PATCH /api/onboarding. */
export interface OnboardingPatch {
  making?: Making;
  company?: Company;
  skip?: boolean;
  dismissChecklist?: boolean;
  showChecklist?: boolean;
}

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** Reads a PATCH body; refuses anything that is not one of the known answers or flags. */
export function parsePatch(body: unknown): { value?: OnboardingPatch; error?: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Send the answers as an object' };
  const b = body as Record<string, unknown>;
  const out: OnboardingPatch = {};
  if (b.making !== undefined) {
    if (!isOneOf(MAKING, b.making)) return { error: 'Unknown answer for what you make' };
    out.making = b.making;
  }
  if (b.company !== undefined) {
    if (!isOneOf(COMPANY, b.company)) return { error: 'Unknown answer for solo or with guests' };
    out.company = b.company;
  }
  for (const flag of ['skip', 'dismissChecklist', 'showChecklist'] as const) {
    if (b[flag] === undefined) continue;
    if (b[flag] !== true) return { error: `${flag} must be true` };
    out[flag] = true;
  }
  if (Object.keys(out).length === 0) return { error: 'Nothing to change' };
  return { value: out };
}

/** The Mongo $set / $unset for a parsed patch. */
export function patchUpdate(p: OnboardingPatch, now: Date): { $set: Record<string, unknown>; $unset: Record<string, ''> } {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, ''> = {};
  if (p.making) $set['onboarding.making'] = p.making;
  if (p.company) $set['onboarding.company'] = p.company;
  if (p.making || p.company) $set['onboarding.answeredAt'] = now;
  if (p.skip) $set['onboarding.skippedAt'] = now;
  if (p.dismissChecklist) $set['onboarding.checklistDismissedAt'] = now;
  if (p.showChecklist) $unset['onboarding.checklistDismissedAt'] = '';
  return { $set, $unset };
}

/** Milliseconds a time zone is ahead of UTC at `at` (0 for an unknown zone). */
export function zoneOffsetMs(timeZone: string | undefined, at: Date): number {
  if (!timeZone) return 0;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
    return Number.isNaN(asUtc) ? 0 : asUtc - Math.floor(at.getTime() / 1000) * 1000;
  } catch {
    return 0;
  }
}

/**
 * A real booking, not a "Record now" session: it has invitees, or was made
 * more than 30 minutes before it starts. Same rule as home's `planned`
 * (frontend components/tape/home/data.ts); the stored local date and time
 * are read in the session's own time zone.
 */
export function isPlannedSession(s: { date?: Date | string; startTime?: string; timezone?: string; createdAt?: Date | string; invitees?: unknown[]; status?: string }): boolean {
  if (s.status === 'cancelled') return false;
  if ((s.invitees?.length ?? 0) > 0) return true;
  if (!s.date || !s.createdAt) return false;
  const ymd = (s.date instanceof Date ? s.date.toISOString() : String(s.date)).slice(0, 10);
  const time = /^\d{1,2}:\d{2}$/.test(s.startTime ?? '') ? s.startTime!.padStart(5, '0') : '00:00';
  const wall = new Date(`${ymd}T${time}:00Z`);
  const made = new Date(s.createdAt).getTime();
  if (Number.isNaN(wall.getTime()) || Number.isNaN(made)) return false;
  const start = wall.getTime() - zoneOffsetMs(s.timezone, wall);
  return start - made > 30 * 60000;
}

/** Milestones the data shows but the account has not stored yet: write these, with the date the data gives. */
export function missingActivation(stored: Activation | undefined, seen: Activation): Activation {
  const out: Activation = {};
  for (const k of ACTIVATION_EVENTS) {
    if (!stored?.[k] && seen[k]) out[k] = seen[k];
  }
  return out;
}

/** The account was made with onboarding and has neither answered nor skipped. */
export function shouldAsk(o: { startedAt?: Date; answeredAt?: Date; skippedAt?: Date } | undefined): boolean {
  return Boolean(o?.startedAt && !o.answeredAt && !o.skippedAt);
}
