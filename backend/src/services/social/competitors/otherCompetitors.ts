import mongoose from 'mongoose';
import { ChannelStat, Competitor } from '../../../models/Competitor';
import { SocialAccount } from '../../../models/SocialAccount';
import { logger } from '../../../utils/logger';
import { nextDailyRead, parseInstagramRef, parseXRef, utcDay } from '../../../utils/competitorRules';
import { accountById, tokenDepsFor } from '../accounts';
import { grants } from '../oauth';
import { withToken } from '../tokens';
import { isSocialError, type Http } from '../types';
import { CompetitorError } from './access';
import { igOwn, igPublic, xByIds, xByName, type PublicAccount } from './otherPlatforms';

/**
 * Followed Instagram and X accounts (social-demographics-competitors): which
 * platforms Cue can follow and why not the others, the workspace's way in
 * (its own connected account), adding one, and the daily read. YouTube has
 * its own budgeted path (competitors.ts, daily.ts).
 */

type Id = mongoose.Types.ObjectId;
export type OtherPlatform = 'instagram' | 'x';
const KEEP_MS = 400 * 86_400_000;

/** Every platform the screen names: whether Cue follows other accounts there, and if not, why (said in place). */
export const COMPETITOR_SUPPORT: Record<string, { available: boolean; note: string }> = {
  youtube: { available: true, note: '' },
  instagram: { available: true, note: 'Instagram shares numbers for Business and Creator accounts only, not personal ones.' },
  x: { available: true, note: '' },
  tiktok: { available: false, note: "Not available on TikTok: its API does not share other accounts' numbers with apps like Cue, and Cue does not scrape." },
  facebook: { available: false, note: "Not available on Facebook: reading other Pages needs Meta's Page Public Metadata Access review, which Cue does not have." },
  linkedin: { available: false, note: "Not available on LinkedIn: its API does not share other members' or pages' numbers with apps like Cue." },
};

const NEEDS: Record<OtherPlatform, string> = {
  instagram: 'Connect your Instagram Business or Creator account and allow results (Publish > Results) so Cue can read public Instagram numbers.',
  x: 'Connect your X account in Settings > Publishing accounts so Cue can read public X numbers.',
};

const PREFIX: Record<OtherPlatform, string> = { instagram: 'ig:', x: 'x:' };

interface OwnLean { _id: Id; externalId: string; name: string; status: string; scopes?: string[] }

/** The workspace's own connected accounts on a platform that can read others (Instagram: with results allowed). */
export async function ownAccounts(workspaceId: Id, platform: OtherPlatform): Promise<OwnLean[]> {
  const rows = await SocialAccount.find({ workspaceId, platform }).select('_id externalId name status scopes').lean<OwnLean[]>();
  return rows.filter((a) => platform !== 'instagram' || grants('instagram', a.scopes ?? [], 'analytics'));
}

export const ownId = (platform: OtherPlatform, externalId: string): string => `${PREFIX[platform]}${externalId}`;

async function withOwn<T>(workspaceId: Id, platform: OtherPlatform, http: Http, fn: (token: string, externalId: string) => Promise<T>): Promise<T> {
  const own = (await ownAccounts(workspaceId, platform)).find((a) => a.status === 'connected');
  const acc = own ? await accountById(own._id) : null;
  if (!acc) throw new CompetitorError(409, NEEDS[platform], `needs-${platform}`);
  return withToken(acc, tokenDepsFor(acc, http), (token) => fn(token, acc.externalId));
}

export const parseOtherRef = (platform: OtherPlatform, raw: unknown): string | null => (platform === 'instagram' ? parseInstagramRef(raw) : parseXRef(raw));

export const BAD_REF: Record<OtherPlatform, string> = {
  instagram: 'Paste an Instagram username, @username or instagram.com link.',
  x: 'Paste an X username, @username or x.com link.',
};

/** Looks the account up once (the add); null = the platform has none it will share. */
export async function findOther(workspaceId: Id, platform: OtherPlatform, name: string, http: Http, now: number): Promise<{ found: PublicAccount | null; own: string }> {
  try {
    return await withOwn(workspaceId, platform, http, async (token, externalId) => ({
      found: platform === 'instagram' ? await igPublic(http, token, externalId, name, now) : await xByName(http, token, name, now),
      own: ownId(platform, externalId),
    }));
  } catch (error) {
    if (isSocialError(error)) throw new CompetitorError(error.kind === 'quota' ? 429 : 502, error.message, error.kind === 'quota' ? 'quota' : platform);
    throw error;
  }
}

async function saveStats(workspaceId: Id, rows: Array<{ a: PublicAccount; own: boolean }>, now: number): Promise<void> {
  const day = utcDay(now);
  for (const { a, own } of rows) {
    const set: Record<string, unknown> = {
      own, videos: a.posts, recentUploads: a.recent, takenAt: new Date(now), expiresAt: new Date(now + KEEP_MS),
      ...(a.followers !== undefined ? { subscribers: a.followers } : {}), ...(a.avgEngagement !== undefined ? { avgEngagement: a.avgEngagement } : {}),
    };
    await ChannelStat.updateOne({ workspaceId, channelId: a.id, day }, { $set: set }, { upsert: true });
  }
}

/** Reads own + followed accounts of one platform: Instagram one call each, X one call for all. */
async function readAll(platform: OtherPlatform, http: Http, token: string, externalId: string, comps: Array<{ channelId: string; handle?: string }>, now: number): Promise<Array<{ a: PublicAccount; own: boolean }>> {
  if (platform === 'x') {
    const got = await xByIds(http, token, [externalId, ...comps.map((c) => c.channelId.slice(2))], now);
    return [...got.values()].map((a) => ({ a, own: a.id === ownId('x', externalId) }));
  }
  const out = [{ a: await igOwn(http, token, externalId, now), own: true }];
  for (const c of comps) {
    const a = c.handle ? await igPublic(http, token, externalId, c.handle.replace(/^@/, ''), now) : null;
    if (a && a.id === c.channelId) out.push({ a, own: false });
  }
  return out;
}

/** The daily read of one platform's followed accounts in a workspace; the number of accounts read. */
export async function readOtherPlatform(workspaceId: Id, platform: OtherPlatform, http: Http, now: number): Promise<number> {
  const comps = await Competitor.find({ workspaceId, platform }).select('_id channelId handle').lean<Array<{ _id: Id; channelId: string; handle?: string }>>();
  if (!comps.length) return 0;
  const ids = comps.map((c) => c._id);
  const next = nextDailyRead(now);
  try {
    const rows = await withOwn(workspaceId, platform, http, (token, externalId) => readAll(platform, http, token, externalId, comps, now));
    await saveStats(workspaceId, rows, now);
    const seen = new Set(rows.map((r) => r.a.id));
    await Competitor.updateMany({ _id: { $in: comps.filter((c) => seen.has(c.channelId)).map((c) => c._id) } }, { $set: { lastReadAt: new Date(now), nextReadAt: next }, $unset: { error: 1 } });
    const gone = platform === 'instagram' ? 'Instagram no longer shares this account: it may be renamed, personal or private now.' : 'X no longer shows this account.';
    await Competitor.updateMany({ _id: { $in: comps.filter((c) => !seen.has(c.channelId)).map((c) => c._id) } }, { $set: { nextReadAt: next, error: gone } });
    return rows.length;
  } catch (error) {
    const known = error instanceof CompetitorError || isSocialError(error);
    const message = known ? error.message : 'Cue could not read the accounts. It will try again.';
    const retryAt = isSocialError(error) ? (error as { retryAt?: Date }).retryAt : undefined;
    const at = error instanceof CompetitorError ? next : retryAt ?? new Date(now + 3 * 3_600_000);
    await Competitor.updateMany({ _id: { $in: ids } }, { $set: { nextReadAt: at, error: message } });
    if (!known) logger.warn('Competitor read failed', { platform, error: (error as Error).message });
    return 0;
  }
}
