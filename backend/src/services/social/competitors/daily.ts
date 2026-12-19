import mongoose from 'mongoose';
import { ChannelStat, Competitor } from '../../../models/Competitor';
import { logger } from '../../../utils/logger';
import { averageOf, dailyUnits, nextDailyRead, utcDay } from '../../../utils/competitorRules';
import { nextReset } from '../quota';
import { isSocialError } from '../types';
import { CompetitorError, ownYoutube, withYoutubeAuth, type CompetitorDeps } from './access';
import { channelsById, latestUploads, videoViews, type ChannelInfo, type YtAuth } from './youtubeChannels';
import { readOtherPlatform } from './otherCompetitors';

/**
 * The daily read of followed channels (part of the hourly loop
 * 'social-analytics', services/social/analyticsLoop.ts): for each workspace
 * whose competitors are due, one channels.list for its competitors and own
 * connected channels together, the latest 10 uploads of each and their views,
 * stored as that UTC day's ChannelStat. The whole read is checked against the
 * competitor budget first (access.ts); short of it, the workspace waits for
 * YouTube's reset. Units are counted as they are spent.
 */

type Id = mongoose.Types.ObjectId;
const KEEP_MS = 400 * 86_400_000;
const UPLOADS = 10;
const PER_PASS = 20;

export interface ReadResult { channels: number; units: number; waiting?: boolean; error?: string }

async function spend(deps: CompetitorDeps, units: number, used: { units: number }): Promise<void> {
  used.units += units;
  await deps.budget.spend(units, deps.now);
}

/** Average views of each channel's latest uploads, and how many came out in the last 30 days. */
async function uploadsOf(auth: YtAuth, channels: ChannelInfo[], deps: CompetitorDeps, used: { units: number }): Promise<Map<string, { avg: number | null; recent: number }>> {
  const latest = new Map<string, Array<{ id: string; at: number }>>();
  for (const c of channels) {
    if (!c.uploads) continue;
    latest.set(c.id, await latestUploads(deps.http, auth, c.uploads, UPLOADS));
    await spend(deps, 1, used);
  }
  const ids = [...latest.values()].flat().map((v) => v.id);
  const views = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 50) {
    for (const [k, v] of await videoViews(deps.http, auth, ids.slice(i, i + 50))) views.set(k, v);
    await spend(deps, 1, used);
  }
  const out = new Map<string, { avg: number | null; recent: number }>();
  for (const [ch, vids] of latest) {
    out.set(ch, { avg: averageOf(vids.map((v) => views.get(v.id) ?? NaN)), recent: vids.filter((v) => v.at >= deps.now - 30 * 86_400_000).length });
  }
  return out;
}

async function saveStats(workspaceId: Id, channels: ChannelInfo[], uploads: Map<string, { avg: number | null; recent: number }>, own: Set<string>, now: number): Promise<void> {
  const day = utcDay(now);
  for (const c of channels) {
    const u = uploads.get(c.id);
    const set: Record<string, unknown> = {
      own: own.has(c.id), videos: c.videos, views: c.views, recentUploads: u?.recent ?? 0, takenAt: new Date(now), expiresAt: new Date(now + KEEP_MS),
      ...(c.subscribers !== undefined ? { subscribers: c.subscribers } : {}), ...(u?.avg !== null && u?.avg !== undefined ? { avgViews: u.avg } : {}),
    };
    await ChannelStat.updateOne({ workspaceId, channelId: c.id, day }, { $set: set }, { upsert: true });
  }
}

/** Reads one workspace now (the daily pass, and the dev hook for browser tests): YouTube within its budget, then Instagram and X. */
export async function readWorkspace(workspaceId: Id, deps: CompetitorDeps): Promise<ReadResult> {
  const yt = await readYoutubeWorkspace(workspaceId, deps);
  let others = 0;
  for (const p of ['instagram', 'x'] as const) others += await readOtherPlatform(workspaceId, p, deps.http, deps.now);
  return { ...yt, channels: yt.channels + others };
}

async function readYoutubeWorkspace(workspaceId: Id, deps: CompetitorDeps): Promise<ReadResult> {
  const comps = await Competitor.find({ workspaceId, platform: { $in: ['youtube', null] } }).select('_id channelId').lean<Array<{ _id: Id; channelId: string }>>();
  const own = new Set((await ownYoutube(workspaceId)).map((a) => a.externalId).filter(Boolean));
  const ids = [...new Set([...own, ...comps.map((c) => c.channelId)])];
  if (!comps.length || !ids.length) return { channels: 0, units: 0 };
  const compIds = comps.map((c) => c._id);
  if (!(await deps.budget.canSpend(dailyUnits(ids.length, UPLOADS), deps.now))) {
    const at = new Date(nextReset(deps.now).getTime() + 5 * 60_000);
    await Competitor.updateMany({ _id: { $in: compIds } }, { $set: { nextReadAt: at, error: "Waiting for YouTube's daily limit to reset; uploads go first." } });
    return { channels: 0, units: 0, waiting: true };
  }
  const used = { units: 0 };
  try {
    const got = await withYoutubeAuth(workspaceId, deps, async (auth) => {
      const found = new Map<string, ChannelInfo>();
      for (let i = 0; i < ids.length; i += 50) {
        for (const [k, v] of await channelsById(deps.http, auth, ids.slice(i, i + 50))) found.set(k, v);
        await spend(deps, 1, used);
      }
      const channels = [...found.values()];
      return { channels, uploads: await uploadsOf(auth, channels, deps, used) };
    });
    await saveStats(workspaceId, got.channels, got.uploads, own, deps.now);
    const seen = new Set(got.channels.map((c) => c.id));
    const next = nextDailyRead(deps.now);
    await Competitor.updateMany({ _id: { $in: comps.filter((c) => seen.has(c.channelId)).map((c) => c._id) } }, { $set: { lastReadAt: new Date(deps.now), nextReadAt: next }, $unset: { error: 1 } });
    await Competitor.updateMany({ _id: { $in: comps.filter((c) => !seen.has(c.channelId)).map((c) => c._id) } }, { $set: { nextReadAt: next, error: 'YouTube no longer shows this channel, or it is not public.' } });
    return { channels: got.channels.length, units: used.units };
  } catch (error) {
    const message = error instanceof CompetitorError || isSocialError(error) ? error.message : 'Cue could not read the channels. It will try again.';
    const quota = isSocialError(error) && error.kind === 'quota';
    const at = quota ? new Date(nextReset(deps.now).getTime() + 5 * 60_000) : new Date(deps.now + 3 * 3_600_000);
    await Competitor.updateMany({ _id: { $in: compIds } }, { $set: { nextReadAt: at, error: message } });
    if (!(error instanceof CompetitorError)) logger.warn('Competitor read failed', { error: (error as Error).message });
    return { channels: 0, units: used.units, error: message };
  }
}

/** One pass: workspaces with a competitor due, each claimed first so two servers never read the same one. */
export async function competitorPass(deps: CompetitorDeps): Promise<number> {
  const due = (await Competitor.distinct('workspaceId', { nextReadAt: { $lte: new Date(deps.now) } })).slice(0, PER_PASS) as Id[];
  let read = 0;
  for (const ws of due) {
    const claim = await Competitor.updateMany({ workspaceId: ws, nextReadAt: { $lte: new Date(deps.now) } }, { $set: { nextReadAt: new Date(deps.now + 30 * 60_000) } });
    if (!claim.modifiedCount) continue;
    const r = await readWorkspace(ws, deps);
    if (r.channels) read++;
  }
  return read;
}
