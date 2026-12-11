import { Request, Response } from 'express';
import { viewingAs } from '../startup/readOnlyGuard';
import mongoose from 'mongoose';
import { Edit, Export, Project, Recording } from '../models/Project';
import {
  containsText, editListFilter, editListSort, exportSummary, exportSummaryPipeline, libraryKeyOf, NAME_COLLATION, outdatedPipeline,
  pageWindow, parseEditListQuery, READY_STATUSES, showScope, summariesBy, type EditListQuery, type SummaryFacets,
} from '../services/editLibrary';
import { docHashOf } from '../utils/docHash';
import { logger } from '../utils/logger';
import { workspaceScope } from '../services/workspaceAccess';
import { posterPaths } from '../services/posterUrl';
import { NOT_TRASHED } from '../utils/trashRules';

/**
 * GET /api/edits/all: every edit the caller has made, across shows and takes,
 * one page at a time, with its show, its take and what its exports say
 * (ready, out of date, rendering). Owner only: the filter is pinned to the
 * caller and their shows (services/editLibrary.ts editListFilter).
 *
 * Query: q (edit, show or take name), show (a show id), has (all, exported,
 * outdated, none), sort (recent, name, length), page (from 1), limit (up to 60).
 * Queries per request: shows, the docHash backfill check, take names when
 * searching, one export query for the has filter, count + page, the page's
 * takes, one export aggregate for the page, per-show counts. No per-row queries.
 */

type Id = mongoose.Types.ObjectId;
interface EditRow { _id: Id; name: string; projectId: Id; recordingId: Id; duration?: number; rev?: number; docHash?: string; updatedAt: Date; createdAt: Date }
interface TakeRow { _id: Id; name: string; sessionId?: Id; thumbnail?: string; posterKey?: string; audioOnly?: boolean }

const BACKFILL_BATCH = 200;
const MAX_NAME_MATCHES = 500;

/**
 * Edits saved before their fingerprint was stored get it now, once, so the
 * out-of-date filter and the rows can compare without loading documents.
 * A save that lands in between wins: the write only applies to the rev that was read.
 */
async function backfillDocHashes(userId: Id): Promise<void> {
  if (viewingAs()) return; // staff "view as" reads write nothing
  const old = await Edit.find({ userId, docHash: { $exists: false } }).select('timeline rev').limit(BACKFILL_BATCH).lean<Array<{ _id: Id; timeline: unknown; rev?: number }>>();
  if (old.length === 0) return;
  await Edit.bulkWrite(old.map((e) => {
    const t = (e.timeline ?? {}) as Record<string, unknown>;
    return { updateOne: { filter: { _id: e._id, userId, docHash: { $exists: false }, rev: e.rev ?? 1 }, update: { $set: { docHash: docHashOf({ ...t, people: t.people ?? {} }) } } } };
  }), { ordered: false });
}

/** Which edits the export filter keeps or drops; undefined when it does not filter. */
async function exportFilter(userId: Id, has: EditListQuery['has']): Promise<{ onlyIds?: Id[]; notIds?: Id[] }> {
  if (has === 'all') return {};
  if (has === 'outdated') {
    const rows = await Export.aggregate<{ _id: Id }>(outdatedPipeline(String(userId), Edit.collection.name));
    return { onlyIds: rows.map((r) => r._id) };
  }
  const exported = (await Export.distinct('editId', { userId, editId: { $exists: true }, status: { $in: [...READY_STATUSES] } })) as Id[];
  return has === 'exported' ? { onlyIds: exported } : { notIds: exported };
}

async function nameMatches(q: string, shows: Array<{ _id: Id; name: string }>, projectIds: Id[]): Promise<{ matchingProjectIds: Id[]; matchingRecordingIds: Id[] }> {
  if (!q) return { matchingProjectIds: [], matchingRecordingIds: [] };
  const needle = q.toLowerCase();
  const takes = await Recording.find({ projectId: { $in: projectIds }, name: containsText(q), ...NOT_TRASHED }).select('_id').limit(MAX_NAME_MATCHES).lean<Array<{ _id: Id }>>();
  return { matchingProjectIds: shows.filter((s) => s.name.toLowerCase().includes(needle)).map((s) => s._id), matchingRecordingIds: takes.map((t) => t._id) };
}

function rowOf(e: EditRow, take: TakeRow | undefined, showName: string, facets: ReturnType<typeof summariesBy>, poster: string | null) {
  const id = String(e._id);
  return {
    id, name: e.name, rev: e.rev ?? 1, duration: e.duration ?? 0, updatedAt: e.updatedAt.toISOString(), createdAt: e.createdAt.toISOString(),
    show: { id: String(e.projectId), name: showName },
    take: { id: String(e.recordingId), name: take?.name ?? 'Take', key: take ? libraryKeyOf(take) : `rec-${e.recordingId}`, thumbnail: Boolean(take?.thumbnail), poster, audioOnly: Boolean(take?.audioOnly) },
    exports: exportSummary(e, facets.ready.get(id), facets.active.get(id)),
  };
}

/** Each show with how many of the caller's edits it holds (for the side list), in one aggregate. */
async function showCounts(userId: Id, shows: Array<{ _id: Id; name: string }>) {
  const counts = await Edit.aggregate<{ _id: Id; n: number }>([{ $match: { userId, projectId: { $in: shows.map((s) => s._id) }, ...NOT_TRASHED } }, { $group: { _id: '$projectId', n: { $sum: 1 } } }]);
  const by = new Map(counts.map((c) => [String(c._id), c.n]));
  return shows.map((s) => ({ id: String(s._id), name: s.name, edits: by.get(String(s._id)) ?? 0 })).filter((s) => s.edits > 0);
}

async function pageOf(userId: Id, query: EditListQuery) {
  // Your edits in the shows of the workspace the app shows (services/workspaceAccess.ts).
  const shows = await Project.find((await workspaceScope(String(userId))).filter).select('name').lean<Array<{ _id: Id; name: string }>>();
  const projectIds = showScope(shows.map((s) => s._id), query.showId);
  await backfillDocHashes(userId);
  const [names, byExport] = await Promise.all([nameMatches(query.q, shows, projectIds), exportFilter(userId, query.has)]);
  const filter = editListFilter({ userId: String(userId), projectIds, q: query.q, ...names, ...byExport });
  if (!filter) return null;
  const { skip, limit } = pageWindow(query);
  const find = Edit.find(filter).select('name projectId recordingId duration rev docHash updatedAt createdAt').sort(editListSort(query.sort)).skip(skip).limit(limit);
  if (query.sort === 'name') find.collation(NAME_COLLATION);
  const [total, edits, perShow] = await Promise.all([Edit.countDocuments(filter), find.lean<EditRow[]>(), showCounts(userId, shows)]);
  const ids = edits.map((e) => e._id);
  const [takes, facetRows] = await Promise.all([
    Recording.find({ _id: { $in: edits.map((e) => e.recordingId) } }).select('name sessionId thumbnail posterKey audioOnly').lean<TakeRow[]>(),
    ids.length ? Export.aggregate<SummaryFacets>(exportSummaryPipeline(ids, String(userId))) : Promise.resolve([] as SummaryFacets[]),
  ]);
  const takeBy = new Map(takes.map((t) => [String(t._id), t]));
  const showName = new Map(shows.map((s) => [String(s._id), s.name]));
  const facets = summariesBy(facetRows[0]);
  const posters = await posterPaths(takes);
  return {
    edits: edits.map((e) => rowOf(e, takeBy.get(String(e.recordingId)), showName.get(String(e.projectId)) ?? 'Show', facets, posters.get(String(e.recordingId)) ?? null)),
    total, page: query.page, limit: query.limit, hasMore: skip + edits.length < total, shows: perShow,
  };
}

export const listAllEdits = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user?.userId);
    if (!mongoose.Types.ObjectId.isValid(userId)) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const page = await pageOf(new mongoose.Types.ObjectId(userId), parseEditListQuery(req.query as Record<string, unknown>));
    if (!page) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.json({ success: true, ...page });
  } catch (error) {
    logger.error('listAllEdits failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your edits' });
  }
};
