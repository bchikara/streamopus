import mongoose from 'mongoose';
import { ChannelStat, Competitor } from '../../../models/Competitor';
import { currentWorkspace } from '../../workspaceAccess';
import { can } from '../../../utils/workspaceRoles';
import { changeOver, MAX_COMPETITORS, parseChannelRef, utcDay, type StatPoint } from '../../../utils/competitorRules';
import { isSocialError } from '../types';
import { authKind, CompetitorError, ownYoutube, withYoutubeAuth, type AuthKind, type CompetitorDeps } from './access';
import { findChannel, type ChannelInfo } from './youtubeChannels';

/**
 * Competitors in the current workspace (Publish > Audience): any member reads,
 * editors and up add and remove. Up to MAX_COMPETITORS (10); adding asks
 * YouTube once (1 unit, through the competitor budget) to check the channel
 * exists and stores its first numbers; the daily read does the rest.
 */

type Id = mongoose.Types.ObjectId;
const SERIES_DAYS = 90;

export interface ChannelRow {
  id: string | null; channelId: string; title: string; handle?: string; own: boolean;
  latest: { day: string; subscribers?: number; videos: number; views: number; avgViews?: number; recentUploads: number } | null;
  change7: { subscribers: number | null; views: number | null; videos: number | null };
  change30: { subscribers: number | null; views: number | null; videos: number | null };
  series: StatPoint[];
  error?: string;
}

export interface CompetitorsView { max: number; canEdit: boolean; auth: AuthKind; quota: { used: number; cap: number }; channels: ChannelRow[] }

interface StatLean { channelId: string; day: string; subscribers?: number; videos: number; views: number; avgViews?: number; recentUploads: number }

async function scope(userId: string, edit: boolean): Promise<{ workspaceId: Id; canEdit: boolean }> {
  const { ws, role } = await currentWorkspace(userId);
  const canEdit = can(role, 'edit');
  if (edit && !canEdit) throw new CompetitorError(403, 'Editors, admins and owners of this workspace choose the channels to follow.');
  return { workspaceId: ws._id as Id, canEdit };
}

const changes = (s: StatPoint[], d: number) => ({ subscribers: changeOver(s, 'subscribers', d), views: changeOver(s, 'views', d), videos: changeOver(s, 'videos', d) });

function rowOf(base: Omit<ChannelRow, 'latest' | 'change7' | 'change30' | 'series'>, stats: StatLean[]): ChannelRow {
  const series: StatPoint[] = stats.map((s) => ({ day: s.day, subscribers: s.subscribers, videos: s.videos, views: s.views, avgViews: s.avgViews }));
  const last = stats[stats.length - 1];
  return {
    ...base, series, change7: changes(series, 7), change30: changes(series, 30),
    latest: last ? { day: last.day, subscribers: last.subscribers, videos: last.videos, views: last.views, avgViews: last.avgViews, recentUploads: last.recentUploads } : null,
  };
}

export async function listCompetitors(userId: string, deps: Pick<CompetitorDeps, 'budget' | 'apiKey' | 'now'>): Promise<CompetitorsView> {
  const { workspaceId, canEdit } = await scope(userId, false);
  const [comps, own] = await Promise.all([
    Competitor.find({ workspaceId }).sort({ createdAt: 1 }).lean<Array<{ _id: Id; channelId: string; title: string; handle?: string; error?: string }>>(),
    ownYoutube(workspaceId),
  ]);
  const ids = [...own.map((a) => a.externalId), ...comps.map((c) => c.channelId)];
  const stats = await ChannelStat.find({ workspaceId, channelId: { $in: ids }, day: { $gte: utcDay(deps.now - SERIES_DAYS * 86_400_000) } })
    .sort({ day: 1 }).select('channelId day subscribers videos views avgViews recentUploads').lean<StatLean[]>();
  const of = (id: string) => stats.filter((s) => s.channelId === id);
  const channels = [
    ...own.map((a) => rowOf({ id: null, channelId: a.externalId, title: a.name, own: true }, of(a.externalId))),
    ...comps.map((c) => rowOf({ id: String(c._id), channelId: c.channelId, title: c.title || c.channelId, ...(c.handle ? { handle: c.handle } : {}), own: false, ...(c.error ? { error: c.error } : {}) }, of(c.channelId))),
  ];
  return { max: MAX_COMPETITORS, canEdit, auth: await authKind(workspaceId, deps.apiKey), quota: await deps.budget.view(deps.now), channels };
}

/** Adds a channel by id, @handle or YouTube link. */
export async function addCompetitor(userId: string, raw: unknown, deps: CompetitorDeps): Promise<ChannelRow> {
  const { workspaceId } = await scope(userId, true);
  const ref = parseChannelRef(raw);
  if (!ref) throw new CompetitorError(400, 'Paste a YouTube channel id (UC...), an @handle or a youtube.com/channel or youtube.com/@ link.', 'bad-channel');
  if ((await Competitor.countDocuments({ workspaceId })) >= MAX_COMPETITORS) throw new CompetitorError(409, `You follow ${MAX_COMPETITORS} channels, the most there can be. Remove one first.`, 'limit');
  if (ref.kind === 'id' && (await Competitor.exists({ workspaceId, channelId: ref.id }))) throw new CompetitorError(409, 'You already follow that channel.', 'duplicate');
  if (!(await deps.budget.canSpend(1, deps.now))) throw new CompetitorError(429, "YouTube's daily limit for this is used up. Try again tomorrow.", 'quota');
  let info: ChannelInfo | null;
  try {
    info = await withYoutubeAuth(workspaceId, deps, async (auth) => {
      const found = await findChannel(deps.http, auth, ref);
      await deps.budget.spend(1, deps.now);
      return found;
    });
  } catch (error) {
    if (isSocialError(error)) throw new CompetitorError(error.kind === 'quota' ? 429 : 502, error.message, error.kind === 'quota' ? 'quota' : 'youtube');
    throw error;
  }
  if (!info) throw new CompetitorError(404, 'YouTube has no public channel by that name.', 'not-found');
  if ((await ownYoutube(workspaceId)).some((a) => a.externalId === info.id)) throw new CompetitorError(409, 'That is your own channel: it is already shown.', 'own');
  return saveNew(userId, workspaceId, info, deps.now);
}

async function saveNew(userId: string, workspaceId: Id, info: { id: string; title: string; handle?: string; subscribers?: number; videos: number; views: number }, now: number): Promise<ChannelRow> {
  let row: { _id: Id };
  try {
    row = { _id: (await Competitor.create({ workspaceId, channelId: info.id, title: info.title, handle: info.handle, addedBy: new mongoose.Types.ObjectId(userId), nextReadAt: new Date(now) }))._id as Id };
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw new CompetitorError(409, 'You already follow that channel.', 'duplicate');
    throw error;
  }
  // Two adds at once can both pass the count: the later one goes.
  const ahead = await Competitor.countDocuments({ workspaceId, _id: { $lte: row._id } });
  if (ahead > MAX_COMPETITORS) {
    await Competitor.deleteOne({ _id: row._id });
    throw new CompetitorError(409, `You follow ${MAX_COMPETITORS} channels, the most there can be. Remove one first.`, 'limit');
  }
  const stat = { channelId: info.id, day: utcDay(now), subscribers: info.subscribers, videos: info.videos, views: info.views, recentUploads: 0 };
  await ChannelStat.updateOne({ workspaceId, channelId: info.id, day: stat.day }, { $setOnInsert: { ...stat, own: false, takenAt: new Date(now), expiresAt: new Date(now + 400 * 86_400_000) } }, { upsert: true });
  return rowOf({ id: String(row._id), channelId: info.id, title: info.title, ...(info.handle ? { handle: info.handle } : {}), own: false }, [stat]);
}

export async function removeCompetitor(userId: string, id: string): Promise<void> {
  const { workspaceId } = await scope(userId, true);
  const _id = mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : null;
  const row = _id ? await Competitor.findOneAndDelete({ _id, workspaceId }).lean<{ channelId: string }>() : null;
  if (!row) throw new CompetitorError(404, 'That channel is not followed in this workspace.');
  await ChannelStat.deleteMany({ workspaceId, channelId: row.channelId, own: false });
}

/** Removed workspaces (workspaceCleanup.ts) and account deletion (the adder is forgotten; the workspace keeps the row). */
export async function deleteCompetitorsOf(by: { workspaceIds?: Id[]; userId?: Id }): Promise<void> {
  if (by.workspaceIds?.length) {
    await Promise.all([Competitor.deleteMany({ workspaceId: { $in: by.workspaceIds } }), ChannelStat.deleteMany({ workspaceId: { $in: by.workspaceIds } })]);
  }
  if (by.userId) await Competitor.updateMany({ addedBy: by.userId }, { $unset: { addedBy: 1 } });
}
