import mongoose from 'mongoose';
import { AudienceSnapshot, type Share } from '../../../models/AudienceSnapshot';
import { SocialAccount } from '../../../models/SocialAccount';
import { currentWorkspace } from '../../workspaceAccess';
import { logger } from '../../../utils/logger';
import { accountById, tokenDepsFor } from '../accounts';
import { grants } from '../oauth';
import { pacificDay } from '../quota';
import { countCall } from '../quotaStore';
import { withToken } from '../tokens';
import { isSocialError, type Http, type SocialPlatform } from '../types';
import { readYoutubeAudience, type AudienceRead } from './youtubeAudience';
import { META_MIN_FOLLOWERS, readFacebookAudience, readInstagramAudience } from './metaAudience';
import { metaResultsError } from '../metrics/metaMetrics';

/**
 * Audience details per connected account (social-demographics-competitors;
 * YouTube Studio's Audience tab and Instagram's Insights "Total followers":
 * age and gender, top countries and cities, devices or active hours, each
 * as horizontal shares, and an in-place line where a platform gives nothing
 * or holds it back under its privacy floor). Readers: YouTube
 * (youtubeAudience.ts), Instagram and Facebook Pages (metaAudience.ts).
 * Read once a UTC day by the hourly loop (analyticsLoop.ts) for accounts
 * that allowed results.
 */

type Id = mongoose.Types.ObjectId;
const KEEP_MS = 400 * 86_400_000;
const RETRY_MS = 3 * 3_600_000;
const PER_PASS = 25;
const READ_PLATFORMS = ['youtube', 'instagram', 'facebook'] as const;
type ReadPlatform = typeof READ_PLATFORMS[number];

/**
 * What each platform gives through Cue (checked against the platforms' docs
 * 2026-12): `note` is said under a card whose platform leaves sections out.
 * TikTok's Display API, LinkedIn's member post analytics and X's API give no
 * audience details to apps like Cue.
 */
export const AUDIENCE_SUPPORT: Record<string, { reader: boolean; note: string }> = {
  youtube: { reader: true, note: '' },
  instagram: { reader: true, note: '' },
  facebook: { reader: true, note: 'Facebook shares followers by country and city for Pages. It no longer shares their age, gender or active hours.' },
  tiktok: { reader: false, note: 'Audience details are not available from TikTok: its API does not share them with apps like Cue.' },
  linkedin: { reader: false, note: 'Audience details are not available from LinkedIn: its API does not share them for member posts.' },
  x: { reader: false, note: 'Audience details are not available from X: its API does not share them.' },
};

const NAME: Record<string, string> = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };

export type AudienceState = 'ready' | 'empty' | 'too-small' | 'waiting' | 'needs-permission' | 'reconnect' | 'not-available';

interface Snap { day: string; from: string; to: string; age: Share[]; gender: Share[]; country: Share[]; device: Share[]; city: Share[]; hours: Share[]; followers?: number; views?: number }

export interface AudienceAccount {
  accountId: string; platform: string; name: string; state: AudienceState; message: string;
  /** Said under the shares when the platform leaves some out on purpose. */
  note: string;
  snapshot: Snap | null;
  error?: string;
}

interface SnapLean extends Snap { accountId: Id; error?: string }

const sharesIn = (s: Snap): number => s.age.length + s.gender.length + s.country.length + s.device.length + (s.city?.length ?? 0) + (s.hours?.length ?? 0);

function stateOf(platform: string, status: string, analytics: boolean, good: SnapLean | undefined): { state: AudienceState; message: string } {
  const support = AUDIENCE_SUPPORT[platform];
  if (!support?.reader) return { state: 'not-available', message: support?.note ?? 'Audience details are not available from this platform.' };
  if (status === 'reconnect') return { state: 'reconnect', message: 'Reconnect this account in Settings to read its audience again.' };
  if (!analytics) return { state: 'needs-permission', message: 'Allow results on Publish > Results to see who follows and watches.' };
  if (!good) return { state: 'waiting', message: 'Cue reads the audience once a day. It shows here after the first read.' };
  if (platform !== 'youtube' && good.followers !== undefined && good.followers < META_MIN_FOLLOWERS) {
    return { state: 'too-small', message: `${NAME[platform]} shares audience details only for accounts with ${META_MIN_FOLLOWERS} followers or more, to protect people's privacy. This account has ${good.followers}.` };
  }
  if (sharesIn(good)) return { state: 'ready', message: '' };
  return platform === 'youtube'
    ? { state: 'empty', message: 'Not enough viewers in the last 28 days for YouTube to share audience details.' }
    : { state: 'empty', message: `${NAME[platform]} did not share audience details for this account yet. It leaves out groups of fewer than ${META_MIN_FOLLOWERS} people.` };
}

export async function audienceView(userId: string): Promise<AudienceAccount[]> {
  const { ws } = await currentWorkspace(userId);
  const accs = await SocialAccount.find({ workspaceId: ws._id, platform: { $ne: 'twitch' } }).select('_id platform name status scopes').lean<Array<{ _id: Id; platform: string; name: string; status: string; scopes?: string[] }>>();
  const snaps = await AudienceSnapshot.find({ accountId: { $in: accs.map((a) => a._id) } }).sort({ day: -1 }).limit(accs.length * 3 + 10)
    .select('accountId day from to age gender country device city hours followers views error').lean<SnapLean[]>();
  return accs.map((a) => {
    const mine = snaps.filter((s) => String(s.accountId) === String(a._id));
    const good = mine.find((s) => !s.error);
    const failed = mine[0]?.error;
    const { state, message } = stateOf(a.platform, a.status, grants(a.platform as SocialPlatform, a.scopes ?? [], 'analytics'), good);
    return {
      accountId: String(a._id), platform: a.platform, name: a.name, state, message, note: state === 'ready' ? AUDIENCE_SUPPORT[a.platform]?.note ?? '' : '',
      snapshot: good && state === 'ready' ? {
        day: good.day, from: good.from, to: good.to, age: good.age, gender: good.gender, country: good.country, device: good.device,
        city: good.city ?? [], hours: good.hours ?? [], ...(good.followers !== undefined ? { followers: good.followers } : {}), ...(good.views !== undefined ? { views: good.views } : {}),
      } : null,
      ...(failed && state !== 'not-available' ? { error: failed } : {}),
    };
  });
}

const isReadPlatform = (p: string): p is ReadPlatform => (READ_PLATFORMS as readonly string[]).includes(p);

/** One platform's read with the account's token (Meta: the Page token; externalId = IG user id or Page id). */
function readerFor(platform: ReadPlatform, http: Http, externalId: string, now: number): (token: string) => Promise<AudienceRead> {
  if (platform === 'instagram') return (token) => readInstagramAudience(http, token, externalId, now).catch((e: unknown) => { throw metaResultsError(e, 'Instagram'); });
  if (platform === 'facebook') return (token) => readFacebookAudience(http, token, externalId, now).catch((e: unknown) => { throw metaResultsError(e, 'Facebook'); });
  return (token) => readYoutubeAudience(http, token, now, () => countCall('youtube-analytics', pacificDay(now)));
}

/** Reads one account now and stores the day's row (a failure is stored as the day's error, tried again after 3 h). */
export async function readAccountAudience(accountId: Id, http: Http, now: number): Promise<'read' | 'failed' | 'skipped'> {
  const acc = await accountById(accountId);
  if (!acc || !isReadPlatform(acc.platform) || !grants(acc.platform, acc.scopes ?? [], 'analytics')) return 'skipped';
  const base = { workspaceId: acc.workspaceId, userId: acc.userId, platform: acc.platform, takenAt: new Date(now), expiresAt: new Date(now + KEEP_MS) };
  const day = new Date(now).toISOString().slice(0, 10);
  try {
    const got = await withToken(acc, tokenDepsFor(acc, http), readerFor(acc.platform, http, acc.externalId, now));
    await AudienceSnapshot.updateOne({ accountId: acc._id, day }, { $set: { ...base, ...got }, $unset: { error: 1 } }, { upsert: true });
    return 'read';
  } catch (error) {
    const message = isSocialError(error) ? error.message : 'Cue could not read the audience. It will try again.';
    if (!isSocialError(error)) logger.warn('Audience read failed', { error: (error as Error).message });
    await AudienceSnapshot.updateOne({ accountId: acc._id, day }, { $set: { ...base, error: message }, $setOnInsert: { from: '', to: '', age: [], gender: [], country: [], device: [], city: [], hours: [] } }, { upsert: true });
    return 'failed';
  }
}

/** One pass: YouTube, Instagram and Facebook accounts that allowed results and have no reading today (or a failed one over 3 h old). */
export async function audiencePass(http: Http, now: number, only?: Id[]): Promise<number> {
  const day = new Date(now).toISOString().slice(0, 10);
  const accs = await SocialAccount.find({ platform: { $in: READ_PLATFORMS }, status: 'connected', ...(only ? { workspaceId: { $in: only } } : {}) }).select('_id platform scopes').lean<Array<{ _id: Id; platform: ReadPlatform; scopes?: string[] }>>();
  const ready = accs.filter((a) => grants(a.platform, a.scopes ?? [], 'analytics'));
  let read = 0;
  for (const a of ready) {
    if (read >= PER_PASS) break;
    const has = await AudienceSnapshot.exists({ accountId: a._id, day, $or: [{ error: { $exists: false } }, { takenAt: { $gt: new Date(now - RETRY_MS) } }] });
    if (has) continue;
    if ((await readAccountAudience(a._id, http, now)) === 'read') read++;
  }
  return read;
}

/** With the account (disconnect) or the workspace (removal) or the connector (account deletion). */
export async function deleteAudienceOf(by: { accountId?: Id; workspaceIds?: Id[]; userId?: Id }): Promise<void> {
  if (by.accountId) await AudienceSnapshot.deleteMany({ accountId: by.accountId });
  if (by.workspaceIds?.length) await AudienceSnapshot.deleteMany({ workspaceId: { $in: by.workspaceIds } });
  if (by.userId) await AudienceSnapshot.deleteMany({ userId: by.userId });
}
