import mongoose from 'mongoose';
import { env } from '../../../config/env';
import { ApiQuota } from '../../../models/SocialPost';
import { SocialAccount } from '../../../models/SocialAccount';
import { makeBudget, type EngageBudget } from '../../engage/budget';
import { accountById, fetchHttp, tokenDepsFor } from '../accounts';
import { socialConfig } from '../config';
import type { QuotaStore } from '../quota';
import { mongoQuotaStore } from '../quotaStore';
import { withToken } from '../tokens';
import type { Http } from '../types';
import type { YtAuth } from './youtubeChannels';

/**
 * How the competitor read reaches YouTube and what it may spend.
 *
 * Budget: the shared YouTube day (one Google Cloud project, the same counter
 * uploads, comments, results and live chat use) plus the competitors' own
 * counter `youtube-competitors:<day>`: at most COMPETITOR_YT_SHARE of the day
 * (default 5%, 500 units: about 30 workspaces with 10 competitors each) and
 * never below ENGAGE_RESERVE_UPLOADS uploads' worth left (the same floor as
 * the Engager's, engage/budget.ts). With the server's own API key the units
 * may belong to another project; they are counted here all the same
 * (cautious; OWNER-CONFIRM which project the key is on).
 *
 * Auth: the workspace's connected YouTube channel (its token, refreshed as
 * usual), else YOUTUBE_PUBLIC_API_KEY, else nothing ("connect a channel").
 */

type Id = mongoose.Types.ObjectId;

/** A day counter in ApiQuota under its own prefix, kept 3 days. */
export function dayStore(prefix: string): QuotaStore {
  const id = (day: string) => `${prefix}:${day}`;
  const expiresAt = () => new Date(Date.now() + 3 * 86_400_000);
  return {
    used: async (day) => (await ApiQuota.findById(id(day)).lean<{ units: number }>())?.units ?? 0,
    add: async (day, units) => { await ApiQuota.updateOne({ _id: id(day) }, { $inc: { units }, $setOnInsert: { expiresAt: expiresAt() } }, { upsert: true }); },
    exhaust: async (day, limit) => { await ApiQuota.updateOne({ _id: id(day) }, { $max: { units: limit }, $setOnInsert: { expiresAt: expiresAt() } }, { upsert: true }); },
  };
}

export function competitorBudget(shared: QuotaStore = mongoQuotaStore, own: QuotaStore = dayStore('youtube-competitors')): EngageBudget {
  const yt = socialConfig().youtube;
  return makeBudget(shared, own, { limit: yt.dailyQuota, uploadUnits: yt.uploadUnits, engageShare: env.COMPETITOR_YT_SHARE, reserveUploads: env.ENGAGE_RESERVE_UPLOADS });
}

export interface CompetitorDeps { http: Http; budget: EngageBudget; now: number; apiKey: string }
export const competitorDeps = (): CompetitorDeps => ({ http: fetchHttp, budget: competitorBudget(), now: Date.now(), apiKey: env.YOUTUBE_PUBLIC_API_KEY });

/** The workspace's connected YouTube channels (own channel ids). */
export async function ownYoutube(workspaceId: Id): Promise<Array<{ _id: Id; externalId: string; name: string; status: string }>> {
  return SocialAccount.find({ workspaceId, platform: 'youtube' }).select('_id externalId name status').lean<Array<{ _id: Id; externalId: string; name: string; status: string }>>();
}

export type AuthKind = 'connection' | 'key' | 'none';

export async function authKind(workspaceId: Id, apiKey: string): Promise<AuthKind> {
  const own = await ownYoutube(workspaceId);
  if (own.some((a) => a.status === 'connected')) return 'connection';
  return apiKey ? 'key' : 'none';
}

export class CompetitorError extends Error {
  constructor(public status: number, message: string, public code = '') { super(message); }
}

export const NO_AUTH = 'Connect a YouTube channel in Settings > Publishing accounts so Cue can read public channel numbers.';

/** Runs `fn` with the workspace's way into YouTube: its connected channel first, else the server key. */
export async function withYoutubeAuth<T>(workspaceId: Id, deps: CompetitorDeps, fn: (auth: YtAuth) => Promise<T>): Promise<T> {
  const own = (await ownYoutube(workspaceId)).find((a) => a.status === 'connected');
  const acc = own ? await accountById(own._id) : null;
  if (acc) return withToken(acc, tokenDepsFor(acc, deps.http), (token) => fn({ token }));
  if (deps.apiKey) return fn({ key: deps.apiKey });
  throw new CompetitorError(409, NO_AUTH, 'needs-youtube');
}
