import mongoose from 'mongoose';
import { Edit, Project, Recording } from '../../models/Project';
import { Podcast, PodcastEpisode } from '../../models/Podcast';
import { Track } from '../../models/Track';
import User from '../../models/User';
import { workspaceScope } from '../workspaceAccess';
import { IN_TRASH, TRASH_DAYS, canPurge, canTrash, daysLeft, purgeAt, type TrashKind } from '../../utils/trashRules';
import type { WorkspaceRole } from '../../utils/workspaceRoles';
import { softItem, softRows } from './softList';

/**
 * What the Library's Trash shows: the current workspace's takes and edits in
 * the Trash, and the caller's own podcast episodes (podcasts belong to their
 * maker, not to a workspace). Edits that went in with their take are not
 * listed on their own; the take says "with 2 edits" and they come back with it.
 * Shows, posts, sessions, meetings and memory come from softList.ts.
 * Viewers get `allowed: false` and no rows unless they have sessions,
 * meetings or memory of their own in the Trash.
 */

type Id = mongoose.Types.ObjectId;
const MAX_ROWS = 500;

export interface TrashItem {
  kind: TrashKind; id: string; name: string; where: string;
  deletedAt: string; purgeAt: string; daysLeft: number; deletedBy: string | null;
  sizeBytes: number; withEdits: number; canPurge: boolean;
}

export interface TrashList { allowed: boolean; days: number; items: TrashItem[]; sizeBytes: number }

interface Row { _id: Id; name?: string; title?: string; projectId?: Id; podcastId?: Id; deletedAt: Date; deletedBy?: Id }

async function namesOf(rows: Row[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((r) => r.deletedBy).filter((x): x is Id => Boolean(x)).map(String))];
  const users = await User.find({ _id: { $in: ids } }).select('name').lean<Array<{ _id: Id; name?: string }>>();
  return new Map(users.map((u) => [String(u._id), u.name ?? 'Someone']));
}

async function takeSizes(ids: Id[]): Promise<Map<string, number>> {
  const rows = await Track.aggregate<{ _id: Id; bytes: number }>([{ $match: { recordingId: { $in: ids } } }, { $group: { _id: '$recordingId', bytes: { $sum: { $ifNull: ['$size', 0] } } } }]);
  return new Map(rows.map((r) => [String(r._id), r.bytes]));
}

async function editsWith(ids: Id[]): Promise<Map<string, number>> {
  const rows = await Edit.aggregate<{ _id: Id; n: number }>([{ $match: { trashedWith: { $in: ids }, ...IN_TRASH } }, { $group: { _id: '$trashedWith', n: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

async function workspaceRows(filter: Record<string, unknown>) {
  const shows = await Project.find(filter).select('name').lean<Array<{ _id: Id; name: string }>>();
  const showIds = shows.map((s) => s._id);
  const [takes, edits] = await Promise.all([
    Recording.find({ projectId: { $in: showIds }, still: { $exists: false }, ...IN_TRASH }).select('name projectId deletedAt deletedBy').sort({ deletedAt: -1 }).limit(MAX_ROWS).lean<Row[]>(),
    Edit.find({ projectId: { $in: showIds }, trashedWith: { $exists: false }, ...IN_TRASH }).select('name projectId deletedAt deletedBy').sort({ deletedAt: -1 }).limit(MAX_ROWS).lean<Row[]>(),
  ]);
  return { showName: new Map(shows.map((s) => [String(s._id), s.name])), takes, edits };
}

async function episodeRows(userId: string) {
  const podcasts = await Podcast.find({ userId: new mongoose.Types.ObjectId(userId) }).select('title').lean<Array<{ _id: Id; title: string }>>();
  const episodes = await PodcastEpisode.find({ podcastId: { $in: podcasts.map((p) => p._id) }, ...IN_TRASH }).select('title podcastId deletedAt deletedBy media.sizeBytes').sort({ deletedAt: -1 }).limit(MAX_ROWS).lean<Array<Row & { media?: { sizeBytes?: number } }>>();
  return { podcastName: new Map(podcasts.map((p) => [String(p._id), p.title])), episodes };
}

export async function listTrash(userId: string, now = Date.now()): Promise<TrashList> {
  const scope = await workspaceScope(userId);
  const role: WorkspaceRole = scope.role;
  const own = await softRows(userId, scope);
  // Viewers keep a Trash only for what is theirs alone (their sessions, meetings and memory).
  if (!canTrash(role) && !own.length) return { allowed: false, days: 0, items: [], sizeBytes: 0 };
  const team = canTrash(role);
  const [{ showName, takes, edits }, { podcastName, episodes }] = team
    ? await Promise.all([workspaceRows(scope.filter), episodeRows(userId)])
    : [{ showName: new Map<string, string>(), takes: [] as Row[], edits: [] as Row[] }, { podcastName: new Map<string, string>(), episodes: [] as Array<Row & { media?: { sizeBytes?: number } }> }];
  const [names, sizes, withEdits] = await Promise.all([namesOf([...takes, ...edits, ...episodes, ...own.map((r) => ({ _id: r.id, deletedAt: r.deletedAt, deletedBy: r.deletedBy }))]), takeSizes(takes.map((t) => t._id)), editsWith(takes.map((t) => t._id))]);
  const base = (r: Row, kind: TrashKind, where: string, sizeBytes: number, purger: WorkspaceRole) => ({
    kind, id: String(r._id), name: r.name ?? r.title ?? 'Untitled', where, deletedAt: r.deletedAt.toISOString(), purgeAt: purgeAt(r.deletedAt).toISOString(),
    daysLeft: daysLeft(r.deletedAt, now), deletedBy: r.deletedBy ? names.get(String(r.deletedBy)) ?? null : null,
    sizeBytes, withEdits: kind === 'take' ? withEdits.get(String(r._id)) ?? 0 : 0, canPurge: canPurge(purger, userId, r.deletedBy ? String(r.deletedBy) : null),
  });
  const items: TrashItem[] = [
    ...takes.map((r) => base(r, 'take', showName.get(String(r.projectId)) ?? 'Show', sizes.get(String(r._id)) ?? 0, role)),
    ...edits.map((r) => base(r, 'edit', showName.get(String(r.projectId)) ?? 'Show', 0, role)),
    ...episodes.map((r) => base(r, 'episode', podcastName.get(String(r.podcastId)) ?? 'Podcast', r.media?.sizeBytes ?? 0, 'owner')),
    ...own.map((r) => softItem(r, userId, names, now)),
  ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  return { allowed: true, days: TRASH_DAYS, items, sizeBytes: items.reduce((n, i) => n + i.sizeBytes, 0) };
}
