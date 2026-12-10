import { MIN_LEAD_MS, upcomingSlots, type Slot } from './slots';
import { dayAndWeek } from '../publisher/rules';
import { IG_POSTS_PER_DAY } from './metaQuota';

/**
 * Where each clip of a drip goes in time (tracker social-crosspost-drip).
 * Pattern from Buffer's queue and Typefully's auto-schedule: the clips go
 * into the workspace's own posting times, spread evenly over the chosen
 * days instead of bunching at the front, skipping times another waiting
 * post holds, and never over a platform's daily posting cap or the drip's
 * own "per day" for any chosen account. Pure, so the checks pin it.
 */

/**
 * Posts per account per day each platform takes through its API.
 * OWNER-CONFIRM: TikTok's Content Posting API allows about 15 posts a day
 * per creator; Instagram 50 per 24 h (metaQuota.ts); Facebook Reels 30.
 * YouTube is held by the shared quota (about 6 uploads a day) instead.
 */
export const PLATFORM_DAILY_CAP: Record<string, number> = { tiktok: 15, instagram: IG_POSTS_PER_DAY, facebook: 30, youtube: 6, linkedin: 50, x: 50 };
export const MAX_DRIP_ITEMS = 20;
export const MAX_DRIP_DAYS = 60;
const DAY = 86_400_000;
const SAME_SLOT_MS = 60_000;

export interface DripAccount { id: string; platform: string; /** Times this account already posts at (waiting, sending, sent). */ times: number[] }

export interface DripInput {
  slots: Slot[];
  timeZone: string;
  now: number;
  /** Start of the window (default now). */
  from?: number;
  days: number;
  count: number;
  /** Most posts a drip puts on one account per day (1-5). */
  perDay: number;
  /** Times other waiting posts of the workspace hold. */
  taken: number[];
  accounts: DripAccount[];
}

export type DripPlan = { ok: true; times: number[] } | { ok: false; error: string };


function fits(at: number, i: DripInput, used: Map<string, number[]>): boolean {
  const day = dayAndWeek(at, i.timeZone).day;
  return i.accounts.every((a) => {
    const onDay = [...a.times, ...(used.get(a.id) ?? [])].filter((t) => dayAndWeek(t, i.timeZone).day === day).length;
    const mine = (used.get(a.id) ?? []).filter((t) => dayAndWeek(t, i.timeZone).day === day).length;
    return onDay < (PLATFORM_DAILY_CAP[a.platform] ?? 50) && mine < i.perDay;
  });
}

/**
 * The times a person reviewed (and may have moved) before scheduling: each
 * ahead by the lead time and within the look-ahead, none on a time another
 * waiting post holds, none twice, and every account under its daily caps.
 * Null when they all fit, else why not.
 */
export function checkDripTimes(times: number[], o: { now: number; perDay: number; taken: number[]; accounts: DripAccount[]; timeZone: string; maxAt: number }): string | null {
  const used = new Map<string, number[]>();
  const i: DripInput = { slots: [], timeZone: o.timeZone, now: o.now, days: 0, count: times.length, perDay: o.perDay, taken: o.taken, accounts: o.accounts };
  const sorted = [...times].sort((a, b) => a - b);
  for (let k = 0; k < sorted.length; k++) {
    const at = sorted[k];
    if (at < o.now + MIN_LEAD_MS || at > o.maxAt) return 'Each time must be at least two minutes ahead and within the next 120 days.';
    if (k > 0 && at - sorted[k - 1] < SAME_SLOT_MS) return 'Two clips are at the same time. Move one.';
    if (o.taken.some((x) => Math.abs(x - at) < SAME_SLOT_MS)) return 'Another post already holds one of these times. Plan again.';
    if (!fits(at, i, used)) return 'One of these days is over a platform\'s daily limit or the drip\'s per day. Plan again or spread it out.';
    for (const a of o.accounts) used.set(a.id, [...(used.get(a.id) ?? []), at]);
  }
  return null;
}

/** One time per clip, evenly spread through the free posting times in the window, or why it cannot be done. */
export function planDrip(i: DripInput): DripPlan {
  if (!i.slots.length) return { ok: false, error: 'Add posting times in Publish > Posts > Posting times first; a drip fills them.' };
  if (i.count < 1 || i.count > MAX_DRIP_ITEMS) return { ok: false, error: `Pick 1 to ${MAX_DRIP_ITEMS} clips.` };
  const from = Math.max(i.now, i.from ?? i.now);
  const end = from + i.days * DAY;
  const free = upcomingSlots(i.slots, i.timeZone, from, i.days + 1).filter((t) => t < end && !i.taken.some((x) => Math.abs(x - t) < SAME_SLOT_MS));
  if (free.length < i.count) {
    return { ok: false, error: `Only ${free.length} free posting time${free.length === 1 ? '' : 's'} in ${i.days} days for ${i.count} clips. Spread it over more days or add posting times.` };
  }
  const used = new Map<string, number[]>();
  const chosen = new Set<number>();
  const times: number[] = [];
  const step = free.length / i.count;
  for (let k = 0; k < i.count; k++) {
    const target = Math.floor(k * step);
    const order = [...free.keys()].filter((j) => j >= target).concat([...free.keys()].filter((j) => j < target));
    const j = order.find((x) => !chosen.has(x) && fits(free[x], i, used));
    if (j === undefined) return { ok: false, error: `The daily limits leave room for only ${k} of ${i.count} clips in ${i.days} days. Spread it over more days or allow more per day.` };
    chosen.add(j);
    times.push(free[j]);
    for (const a of i.accounts) used.set(a.id, [...(used.get(a.id) ?? []), free[j]]);
  }
  return { ok: true, times: times.sort((a, b) => a - b) };
}
