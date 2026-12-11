import { YT_UNITS } from './youtubeApi';

/**
 * YouTube Data API quota: one daily budget per Google Cloud project (10,000
 * units by default), reset at midnight Pacific time. Cue counts every unit
 * it spends per Pacific day, says how many uploads are left, waits instead
 * of starting an upload it cannot afford, and on quotaExceeded marks the day
 * spent so every waiting upload holds until the reset.
 */

export interface QuotaStore {
  /** Units spent on `day` so far. */
  used(day: string): Promise<number>;
  add(day: string, units: number): Promise<void>;
  /** YouTube said the quota is gone: count the day as spent. */
  exhaust(day: string, limit: number): Promise<void>;
}

const PT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });

/** The Pacific-time day, YYYY-MM-DD. */
export const pacificDay = (at: number): string => PT.format(new Date(at));

/** The next midnight Pacific time (always on a whole UTC hour: PT is UTC-7 or UTC-8). */
export function nextReset(now: number): Date {
  const today = pacificDay(now);
  let t = Math.floor(now / 3_600_000) * 3_600_000 + 3_600_000;
  for (let i = 0; i < 26 && pacificDay(t) === today; i++) t += 3_600_000;
  return new Date(t);
}

/** Units one upload costs: the insert, plus the thumbnail when one is set, plus each caption track (400), plus a few status checks. */
export const uploadCost = (insertUnits: number, withThumbnail: boolean, captionTracks = 0): number =>
  insertUnits + (withThumbnail ? YT_UNITS.thumbnail : 0) + captionTracks * YT_UNITS.captions + 10;

export interface QuotaView {
  day: string;
  used: number;
  limit: number;
  remaining: number;
  /** Uploads with a thumbnail that still fit today. */
  uploadsLeft: number;
  resetsAt: string;
  /** What one upload with a thumbnail costs, and each caption track on top (the composer's warning). */
  uploadUnits: number;
  captionUnits: number;
}

export async function quotaView(store: QuotaStore, limit: number, insertUnits: number, now = Date.now()): Promise<QuotaView> {
  const day = pacificDay(now);
  const used = Math.min(limit, await store.used(day));
  const remaining = Math.max(0, limit - used);
  return { day, used, limit, remaining, uploadsLeft: Math.floor(remaining / uploadCost(insertUnits, true)), resetsAt: nextReset(now).toISOString(), uploadUnits: uploadCost(insertUnits, true), captionUnits: YT_UNITS.captions };
}

/** Whether an upload may start now, or when to try again. */
export async function canAfford(store: QuotaStore, limit: number, cost: number, now = Date.now()): Promise<{ ok: true } | { ok: false; retryAt: Date }> {
  const used = await store.used(pacificDay(now));
  if (used + cost <= limit) return { ok: true };
  // A few minutes past midnight, so the day has surely turned on Google's side too.
  return { ok: false, retryAt: new Date(nextReset(now).getTime() + 5 * 60_000) };
}

/** An in-memory store, for checks. */
export function memoryQuotaStore(): QuotaStore & { days: Map<string, number> } {
  const days = new Map<string, number>();
  return {
    days,
    used: async (day) => days.get(day) ?? 0,
    add: async (day, units) => { days.set(day, (days.get(day) ?? 0) + units); },
    exhaust: async (day, limit) => { days.set(day, Math.max(days.get(day) ?? 0, limit)); },
  };
}
