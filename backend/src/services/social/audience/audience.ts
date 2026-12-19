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
import { readYoutubeAudience } from './youtubeAudience';

/**
 * Audience details per connected account (social-demographics-competitors;
 * YouTube Studio's Audience tab: age and gender, top countries, devices, each
 * as horizontal shares, and an in-place "not available" line where a platform
 * gives nothing). Only YouTube has a reader. Read once a UTC day by the
 * hourly loop (analyticsLoop.ts) for accounts that allowed results.
 */

type Id = mongoose.Types.ObjectId;
const KEEP_MS = 400 * 86_400_000;
const RETRY_MS = 3 * 3_600_000;
const PER_PASS = 25;

/**
 * What each platform gives through Cue. OWNER-CONFIRM: Instagram and Facebook
 * Pages do give follower demographics through their insights APIs (not built
 * yet); TikTok's Display API, LinkedIn's member post analytics and X's API
 * give none to apps like Cue.
 */
export const AUDIENCE_SUPPORT: Record<string, { reader: boolean; note: string }> = {
  youtube: { reader: true, note: '' },
  tiktok: { reader: false, note: 'Audience details are not available from TikTok: its API does not share them with apps like Cue.' },
  instagram: { reader: false, note: 'Audience details are not available from Instagram in Cue yet.' },
  facebook: { reader: false, note: 'Audience details are not available from Facebook in Cue yet.' },
  linkedin: { reader: false, note: 'Audience details are not available from LinkedIn: its API does not share them for member posts.' },
  x: { reader: false, note: 'Audience details are not available from X: its API does not share them.' },
};

export type AudienceState = 'ready' | 'empty' | 'waiting' | 'needs-permission' | 'reconnect' | 'not-available';

export interface AudienceAccount {
  accountId: string; platform: string; name: string; state: AudienceState; message: string;
  snapshot: { day: string; from: string; to: string; age: Share[]; gender: Share[]; country: Share[]; device: Share[]; views?: number } | null;
  error?: string;
}

interface SnapLean { accountId: Id; day: string; from: string; to: string; age: Share[]; gender: Share[]; country: Share[]; device: Share[]; views?: number; error?: string }

function stateOf(platform: string, status: string, analytics: boolean, good: SnapLean | undefined): { state: AudienceState; message: string } {
  const support = AUDIENCE_SUPPORT[platform];
  if (!support?.reader) return { state: 'not-available', message: support?.note ?? 'Audience details are not available from this platform.' };
  if (status === 'reconnect') return { state: 'reconnect', message: 'Reconnect this account in Settings to read its audience again.' };
  if (!analytics) return { state: 'needs-permission', message: 'Allow results on Publish > Results to see who watches.' };
  if (!good) return { state: 'waiting', message: 'Cue reads the audience once a day. It shows here after the first read.' };
  const any = good.age.length + good.gender.length + good.country.length + good.device.length > 0;
  return any ? { state: 'ready', message: '' } : { state: 'empty', message: 'Not enough viewers in the last 28 days for YouTube to share audience details.' };
}

export async function audienceView(userId: string): Promise<AudienceAccount[]> {
  const { ws } = await currentWorkspace(userId);
  const accs = await SocialAccount.find({ workspaceId: ws._id, platform: { $ne: 'twitch' } }).select('_id platform name status scopes').lean<Array<{ _id: Id; platform: string; name: string; status: string; scopes?: string[] }>>();
  const snaps = await AudienceSnapshot.find({ accountId: { $in: accs.map((a) => a._id) } }).sort({ day: -1 }).limit(accs.length * 3 + 10)
    .select('accountId day from to age gender country device views error').lean<SnapLean[]>();
  return accs.map((a) => {
    const mine = snaps.filter((s) => String(s.accountId) === String(a._id));
    const good = mine.find((s) => !s.error);
    const failed = mine[0]?.error;
    const { state, message } = stateOf(a.platform, a.status, grants(a.platform as SocialPlatform, a.scopes ?? [], 'analytics'), good);
    return {
      accountId: String(a._id), platform: a.platform, name: a.name, state, message,
      snapshot: good && state === 'ready' ? { day: good.day, from: good.from, to: good.to, age: good.age, gender: good.gender, country: good.country, device: good.device, views: good.views } : null,
      ...(failed && state !== 'not-available' ? { error: failed } : {}),
    };
  });
}

/** Reads one account now and stores the day's row (a failure is stored as the day's error, tried again after 3 h). */
export async function readAccountAudience(accountId: Id, http: Http, now: number): Promise<'read' | 'failed' | 'skipped'> {
  const acc = await accountById(accountId);
  if (!acc || acc.platform !== 'youtube' || !grants('youtube', acc.scopes ?? [], 'analytics')) return 'skipped';
  const base = { workspaceId: acc.workspaceId, userId: acc.userId, platform: acc.platform, takenAt: new Date(now), expiresAt: new Date(now + KEEP_MS) };
  const day = new Date(now).toISOString().slice(0, 10);
  try {
    const got = await withToken(acc, tokenDepsFor(acc, http), (token) => readYoutubeAudience(http, token, now, () => countCall('youtube-analytics', pacificDay(now))));
    await AudienceSnapshot.updateOne({ accountId: acc._id, day }, { $set: { ...base, ...got }, $unset: { error: 1 } }, { upsert: true });
    return 'read';
  } catch (error) {
    const message = isSocialError(error) ? error.message : 'Cue could not read the audience. It will try again.';
    if (!isSocialError(error)) logger.warn('Audience read failed', { error: (error as Error).message });
    await AudienceSnapshot.updateOne({ accountId: acc._id, day }, { $set: { ...base, error: message }, $setOnInsert: { from: '', to: '', age: [], gender: [], country: [], device: [] } }, { upsert: true });
    return 'failed';
  }
}

/** One pass: YouTube accounts that allowed results and have no reading today (or a failed one over 3 h old). */
export async function audiencePass(http: Http, now: number, only?: Id[]): Promise<number> {
  const day = new Date(now).toISOString().slice(0, 10);
  const accs = await SocialAccount.find({ platform: 'youtube', status: 'connected', ...(only ? { workspaceId: { $in: only } } : {}) }).select('_id scopes').lean<Array<{ _id: Id; scopes?: string[] }>>();
  const ready = accs.filter((a) => grants('youtube', a.scopes ?? [], 'analytics'));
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
