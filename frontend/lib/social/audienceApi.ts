import { api } from '@/lib/api';
import type { SocialPlatform } from './socialApi';

/**
 * Publish > Audience (backend services/social/audience/, competitors/; REST
 * /api/social/audience and /api/social/competitors).
 */

export interface Share { key: string; share: number }
export type AudienceState = 'ready' | 'empty' | 'waiting' | 'needs-permission' | 'reconnect' | 'not-available';
export interface AudienceAccount {
  accountId: string; platform: SocialPlatform; name: string; state: AudienceState; message: string; error?: string;
  snapshot: { day: string; from: string; to: string; age: Share[]; gender: Share[]; country: Share[]; device: Share[]; views?: number } | null;
}
export interface StatPoint { day: string; subscribers?: number; videos: number; views: number; avgViews?: number }
export interface Change { subscribers: number | null; views: number | null; videos: number | null }
export interface ChannelRow {
  id: string | null; channelId: string; title: string; handle?: string; own: boolean; error?: string;
  latest: { day: string; subscribers?: number; videos: number; views: number; avgViews?: number; recentUploads: number } | null;
  change7: Change; change30: Change; series: StatPoint[];
}
export interface CompetitorsView { max: number; canEdit: boolean; auth: 'connection' | 'key' | 'none'; quota: { used: number; cap: number }; channels: ChannelRow[] }

type Reply<T> = { success?: boolean; message?: string; code?: string; status?: number } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };
const fail = (r: Reply<unknown>, fallback: string) => ({ ok: false as const, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code });

export async function getAudience(): Promise<Result<AudienceAccount[]>> {
  const r = (await api.get('/api/social/audience')) as Reply<{ accounts: AudienceAccount[] }>;
  return r.success && r.accounts ? { ok: true, value: r.accounts } : fail(r, 'Could not load your audience.');
}

export async function getCompetitors(): Promise<Result<CompetitorsView>> {
  const r = (await api.get('/api/social/competitors')) as Reply<CompetitorsView>;
  return r.success && r.channels && r.quota ? { ok: true, value: { max: r.max ?? 10, canEdit: Boolean(r.canEdit), auth: r.auth ?? 'none', quota: r.quota, channels: r.channels } } : fail(r, 'Could not load the channels you follow.');
}

export async function addCompetitor(channel: string): Promise<Result<ChannelRow>> {
  const r = (await api.post('/api/social/competitors', { channel })) as Reply<{ channel: ChannelRow }>;
  return r.success && r.channel ? { ok: true, value: r.channel } : fail(r, 'Could not add the channel.');
}

export async function removeCompetitor(id: string): Promise<Result<true>> {
  const r = (await api.delete(`/api/social/competitors/${encodeURIComponent(id)}`)) as Reply<object>;
  return r.success ? { ok: true, value: true } : fail(r, 'Could not remove the channel.');
}

const AGE: Record<string, string> = { 'age13-17': '13-17', 'age18-24': '18-24', 'age25-34': '25-34', 'age35-44': '35-44', 'age45-54': '45-54', 'age55-64': '55-64', 'age65-': '65+' };
const GENDER: Record<string, string> = { male: 'Male', female: 'Female', user_specified: 'Self-described' };
const DEVICE: Record<string, string> = { MOBILE: 'Phone', DESKTOP: 'Computer', TABLET: 'Tablet', TV: 'TV', GAME_CONSOLE: 'Game console', UNKNOWN_PLATFORM: 'Other' };

let regionNames: Intl.DisplayNames | null = null;
function countryName(code: string): string {
  try {
    regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(code) ?? code;
  } catch { return code; }
}

export const shareLabel = (kind: 'age' | 'gender' | 'country' | 'device', key: string): string =>
  kind === 'age' ? AGE[key] ?? key : kind === 'gender' ? GENDER[key] ?? key : kind === 'device' ? DEVICE[key] ?? key : countryName(key);

/** Ages in their natural order (not by size). */
export const byAge = (xs: Share[]): Share[] => [...xs].sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));

export const signed = (n: number | null, fmt: (v: number) => string): string => (n === null ? '' : `${n > 0 ? '+' : n < 0 ? '-' : ''}${fmt(Math.abs(n))}`);
