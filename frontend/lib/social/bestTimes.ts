import { api } from '@/lib/api';

/** Best posting times (GET /api/social/best-times; backend utils/bestTimeRules.ts). */

export interface BestSlot { day: number; hour: number; score: number; posts: number }
export interface PlatformBest { platform: string; source: 'yours' | 'typical'; posts: number; slots: BestSlot[]; next: string | null }
export interface BestTimes { timeZone: string; minPosts: number; platforms: PlatformBest[] }

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export async function loadBestTimes(tz: string): Promise<BestTimes | null> {
  const r = (await api.get(`/api/social/best-times?tz=${encodeURIComponent(tz)}`)) as { success?: boolean } & Partial<BestTimes>;
  return r.success && r.timeZone && Array.isArray(r.platforms) ? { timeZone: r.timeZone, minPosts: r.minPosts ?? 8, platforms: r.platforms } : null;
}

/** "Wed 18:00" (in the workspace's posting-time zone, as the server read it). */
export const slotLabel = (s: Pick<BestSlot, 'day' | 'hour'>): string => `${DAYS[s.day] ?? '?'} ${String(s.hour).padStart(2, '0')}:00`;

/**
 * The suggested time for a post going to `platforms`: the earliest next best time among them,
 * and whether it comes from the workspace's own results or typical times. Pure.
 */
export function suggestTime(best: BestTimes | null, platforms: string[]): { at: number; platform: string; source: 'yours' | 'typical' } | null {
  if (!best) return null;
  const options = best.platforms.filter((p) => platforms.includes(p.platform) && p.next).map((p) => ({ at: Date.parse(p.next as string), platform: p.platform, source: p.source }));
  const valid = options.filter((o) => Number.isFinite(o.at)).sort((a, b) => a.at - b.at || (a.source === 'yours' ? -1 : 1));
  return valid[0] ?? null;
}
