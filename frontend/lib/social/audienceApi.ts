import { api } from '@/lib/api';
import type { SocialPlatform } from './socialApi';

/**
 * Publish > Audience (backend services/social/audience/, competitors/; REST
 * /api/social/audience and /api/social/competitors).
 */

export interface Share { key: string; share: number }
export type AudienceState = 'ready' | 'empty' | 'too-small' | 'waiting' | 'needs-permission' | 'reconnect' | 'not-available';
export interface AudienceSnapshot {
  day: string; from: string; to: string; age: Share[]; gender: Share[]; country: Share[]; device: Share[];
  /** Instagram and Facebook: top cities. */
  city: Share[];
  /** Instagram: share of the busiest hour per UTC hour "0".."23". */
  hours: Share[];
  followers?: number; views?: number;
}
export interface AudienceAccount {
  accountId: string; platform: SocialPlatform; name: string; state: AudienceState; message: string; error?: string;
  /** What the platform leaves out on purpose, said under the shares. */
  note: string;
  snapshot: AudienceSnapshot | null;
}
export interface StatPoint { day: string; subscribers?: number; videos: number; views: number; avgViews?: number }
export interface Change { subscribers: number | null; views: number | null; videos: number | null }
export type CompetitorPlatform = 'youtube' | 'instagram' | 'x';
export interface ChannelRow {
  id: string | null; platform: CompetitorPlatform; channelId: string; title: string; handle?: string; own: boolean; error?: string;
  latest: { day: string; subscribers?: number; videos: number; views: number; avgViews?: number; avgEngagement?: number; recentUploads: number } | null;
  change7: Change; change30: Change; series: StatPoint[];
}
export interface PlatformState { available: boolean; ready: boolean; note: string }
export interface CompetitorsView {
  max: number; canEdit: boolean; auth: 'connection' | 'key' | 'none'; quota: { used: number; cap: number }; channels: ChannelRow[];
  platforms: Record<string, PlatformState>;
}

type Reply<T> = { success?: boolean; message?: string; code?: string; status?: number } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };
const fail = (r: Reply<unknown>, fallback: string) => ({ ok: false as const, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code });

export async function getAudience(): Promise<Result<AudienceAccount[]>> {
  const r = (await api.get('/api/social/audience')) as Reply<{ accounts: AudienceAccount[] }>;
  return r.success && r.accounts ? { ok: true, value: r.accounts.map((a) => ({ ...a, note: a.note ?? '', snapshot: a.snapshot ? { ...a.snapshot, city: a.snapshot.city ?? [], hours: a.snapshot.hours ?? [] } : null })) } : fail(r, 'Could not load your audience.');
}

export async function getCompetitors(): Promise<Result<CompetitorsView>> {
  const r = (await api.get('/api/social/competitors')) as Reply<CompetitorsView>;
  if (!(r.success && r.channels && r.quota)) return fail(r, 'Could not load the accounts you follow.');
  const channels = r.channels.map((c) => ({ ...c, platform: c.platform ?? 'youtube' }));
  return { ok: true, value: { max: r.max ?? 10, canEdit: Boolean(r.canEdit), auth: r.auth ?? 'none', quota: r.quota, channels, platforms: r.platforms ?? {} } };
}

export async function addCompetitor(channel: string, platform: CompetitorPlatform = 'youtube'): Promise<Result<ChannelRow>> {
  const r = (await api.post('/api/social/competitors', { channel, platform })) as Reply<{ channel: ChannelRow }>;
  return r.success && r.channel ? { ok: true, value: r.channel } : fail(r, 'Could not add the account.');
}

export async function removeCompetitor(id: string): Promise<Result<true>> {
  const r = (await api.delete(`/api/social/competitors/${encodeURIComponent(id)}`)) as Reply<object>;
  return r.success ? { ok: true, value: true } : fail(r, 'Could not remove the account.');
}

const AGE: Record<string, string> = { 'age13-17': '13-17', 'age18-24': '18-24', 'age25-34': '25-34', 'age35-44': '35-44', 'age45-54': '45-54', 'age55-64': '55-64', 'age65-': '65+' };
const GENDER: Record<string, string> = { male: 'Male', female: 'Female', user_specified: 'Self-described', unknown: 'Not given' };
const DEVICE: Record<string, string> = { MOBILE: 'Phone', DESKTOP: 'Computer', TABLET: 'Tablet', TV: 'TV', GAME_CONSOLE: 'Game console', UNKNOWN_PLATFORM: 'Other' };

let regionNames: Intl.DisplayNames | null = null;
function countryName(code: string): string {
  try {
    regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(code) ?? code;
  } catch { return code; }
}

export type ShareKind = 'age' | 'gender' | 'country' | 'device' | 'city';

export const shareLabel = (kind: ShareKind, key: string): string =>
  kind === 'age' ? AGE[key] ?? key : kind === 'gender' ? GENDER[key] ?? key : kind === 'device' ? DEVICE[key] ?? key : kind === 'city' ? key : countryName(key);

export { hourLabel, localHour, localHours } from './audienceHours';

/** Ages in their natural order (not by size). */
export const byAge = (xs: Share[]): Share[] => [...xs].sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));

export const signed = (n: number | null, fmt: (v: number) => string): string => (n === null ? '' : `${n > 0 ? '+' : n < 0 ? '-' : ''}${fmt(Math.abs(n))}`);
