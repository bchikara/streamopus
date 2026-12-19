import mongoose from 'mongoose';
import { NOT_TRASHED } from '../utils/trashRules';

/**
 * "All my edits" (GET /api/edits/all): the pure parts, so they can be checked
 * without a database. Reading the request, the owner-only filter, the order,
 * the one export aggregate, and what each row says about its exports.
 * Checked by services/__checks__/edit-library.check.ts.
 *
 * An export is out of date when the edit's document no longer has the
 * fingerprint the export was made from (utils/docHash.ts); renaming does not
 * count. Exports from before fingerprints were kept compare revisions, the
 * same rule as the editor's export sheet (frontend lib/edit/exports.ts isStale).
 */

type Id = mongoose.Types.ObjectId;

export const PAGE_SIZE = 24;
export const MAX_PAGE_SIZE = 60;
export const MAX_PAGE = 500;
export const MAX_QUERY = 80;
export const READY_STATUSES = ['ready', 'completed'] as const;
export const ACTIVE_EXPORT_STATUSES = ['queued', 'rendering', 'pending', 'processing'] as const;

export const SORTS = ['recent', 'name', 'length'] as const;
export const HAS = ['all', 'exported', 'outdated', 'none'] as const;
export type EditSort = (typeof SORTS)[number];
export type EditHas = (typeof HAS)[number];

export interface EditListQuery { q: string; showId: string | null; has: EditHas; sort: EditSort; page: number; limit: number }

const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && /^[a-f\d]{24}$/i.test(v);
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);
const intIn = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** The request's query, every value checked: only plain strings are read, so an operator object can never reach a filter. */
export function parseEditListQuery(raw: Record<string, unknown>): EditListQuery {
  const q = typeof raw.q === 'string' ? raw.q.trim().slice(0, MAX_QUERY) : '';
  return {
    q,
    showId: isId(raw.show) ? raw.show : null,
    has: oneOf(raw.has, HAS, 'all'),
    sort: oneOf(raw.sort, SORTS, 'recent'),
    page: intIn(raw.page, 1, MAX_PAGE, 1),
    limit: intIn(raw.limit, 1, MAX_PAGE_SIZE, PAGE_SIZE),
  };
}

export const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A case-insensitive "contains" match for typed words, safe to hand to Mongo. */
export const containsText = (q: string): { $regex: string; $options: 'i' } => ({ $regex: escapeRegex(q), $options: 'i' });

/** The caller's shows the list may cover: all of them, or the one asked for when it is theirs (otherwise none). */
export function showScope(owned: Id[], showId: string | null): Id[] {
  if (!showId) return owned;
  return owned.filter((p) => String(p) === showId);
}

export interface FilterInput {
  userId: string;
  /** From showScope: never wider than the caller's own shows. */
  projectIds: Id[];
  q?: string;
  /** Shows and takes whose names match `q`, so searching "weekly" finds every edit of the Weekly show. */
  matchingProjectIds?: Id[];
  matchingRecordingIds?: Id[];
  /** Only these edits (has export / out of date), or none of these (not exported). */
  onlyIds?: Id[];
  notIds?: Id[];
}

/**
 * The Mongo filter for the caller's edits. Null when the caller cannot be
 * named (then nothing is listed). Always pinned to the caller's id and their
 * shows; search, show and export filters only ever narrow it.
 */
export function editListFilter(input: FilterInput): Record<string, unknown> | null {
  if (!isId(input.userId)) return null;
  const filter: Record<string, unknown> = { userId: new mongoose.Types.ObjectId(input.userId), projectId: { $in: input.projectIds }, ...NOT_TRASHED };
  const q = (input.q ?? '').trim();
  if (q) {
    filter.$or = [
      { name: containsText(q) },
      ...(input.matchingProjectIds?.length ? [{ projectId: { $in: input.matchingProjectIds } }] : []),
      ...(input.matchingRecordingIds?.length ? [{ recordingId: { $in: input.matchingRecordingIds } }] : []),
    ];
  }
  const id: Record<string, Id[]> = {};
  if (input.onlyIds) id.$in = input.onlyIds;
  if (input.notIds) id.$nin = input.notIds;
  if (Object.keys(id).length) filter._id = id;
  return filter;
}

/** The order. Ties are broken by id so pages never repeat or skip a row. Name sorts ignore case (see NAME_COLLATION). */
export function editListSort(sort: EditSort): Record<string, 1 | -1> {
  if (sort === 'name') return { name: 1, _id: 1 };
  if (sort === 'length') return { duration: -1, _id: -1 };
  return { updatedAt: -1, _id: -1 };
}
export const NAME_COLLATION = { locale: 'en', strength: 2 } as const;

export const pageWindow = (q: Pick<EditListQuery, 'page' | 'limit'>): { skip: number; limit: number } => ({ skip: (q.page - 1) * q.limit, limit: q.limit });

const ownerMatch = (userId: string) => ({ userId: new mongoose.Types.ObjectId(userId) });

/**
 * One aggregate for a page of edits: per edit, how many exports are ready and
 * the newest ready one, and the exports still waiting or rendering with the
 * newest one's progress. Owner-only like every export read.
 */
export function exportSummaryPipeline(editIds: Id[], userId: string): mongoose.PipelineStage[] {
  return [
    { $match: { editId: { $in: editIds }, ...ownerMatch(userId), status: { $in: [...READY_STATUSES, ...ACTIVE_EXPORT_STATUSES] } } },
    { $project: { doc: 0, takeChapters: 0, files: 0, loudness: 0 } },
    { $sort: { createdAt: -1 } },
    {
      $facet: {
        ready: [
          { $match: { status: { $in: [...READY_STATUSES] } } },
          { $group: { _id: '$editId', n: { $sum: 1 }, latest: { $first: '$$ROOT' } } },
        ],
        active: [
          { $match: { status: { $in: [...ACTIVE_EXPORT_STATUSES] } } },
          { $group: { _id: '$editId', n: { $sum: 1 }, latest: { $first: '$$ROOT' } } },
        ],
      },
    },
  ];
}

/**
 * The caller's edits whose newest ready export is out of date, in one
 * aggregate: newest ready export per edit, joined to the edit, compared by
 * fingerprint (or by revision for exports from before fingerprints).
 */
export function outdatedPipeline(userId: string, editsCollection: string): mongoose.PipelineStage[] {
  return [
    { $match: { ...ownerMatch(userId), editId: { $exists: true }, status: { $in: [...READY_STATUSES] } } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$editId', docHash: { $first: '$docHash' }, rev: { $first: '$rev' } } },
    { $lookup: { from: editsCollection, let: { id: '$_id' }, as: 'edit', pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$id'] }, ...ownerMatch(userId) } }, { $project: { docHash: 1, rev: 1 } }] } },
    { $unwind: '$edit' },
    {
      $match: {
        $expr: {
          $cond: [
            { $and: [{ $gt: [{ $strLenCP: { $ifNull: ['$docHash', ''] } }, 0] }, { $gt: [{ $strLenCP: { $ifNull: ['$edit.docHash', ''] } }, 0] }] },
            { $ne: ['$docHash', '$edit.docHash'] },
            { $lt: [{ $ifNull: ['$rev', 1] }, { $ifNull: ['$edit.rev', 1] }] },
          ],
        },
      },
    },
    { $project: { _id: 1 } },
  ];
}

export interface ExportRowLean {
  _id: Id; editId?: Id; status: string; kind?: string; format: string; resolution?: string; docHash?: string; rev?: number; progress?: number; etaSec?: number;
  fps?: number; range?: { from: number; to: number }; at?: number; gifWidth?: number; preset?: string; chapters?: unknown[]; readyAt?: Date; createdAt: Date;
}
export interface SummaryGroup { _id: Id; n: number; latest: ExportRowLean }
export interface SummaryFacets { ready: SummaryGroup[]; active: SummaryGroup[] }

/** The same rule as the editor's sheet: by fingerprint when both have one, otherwise by revision. */
export function isOutdated(made: { docHash?: string; rev?: number }, edit: { docHash?: string; rev?: number }): boolean {
  if (made.docHash && edit.docHash) return made.docHash !== edit.docHash;
  return (made.rev ?? 1) < (edit.rev ?? 1);
}

export type ExportState = 'none' | 'ready' | 'outdated' | 'rendering';

export interface LastExport {
  id: string; kind: string; format: string; resolution?: string; outdated: boolean; readyAt: string;
  /** Enough to make it again with the same choices (frontend lib/edit/exports.ts choiceOf). */
  fps?: number; range?: { from: number; to: number }; at?: number; gifWidth?: number; preset?: string; chapters?: boolean;
}
export interface ExportSummary {
  /** rendering while one is waiting or rendering; then ready or outdated from the newest ready export; none when nothing is ready. */
  state: ExportState;
  ready: number;
  last?: LastExport;
  rendering?: { count: number; progress: number; etaSec?: number };
}

const KIND_OF_FORMAT = (format: string): string => (format === 'mp4' || format === 'mov' ? 'video' : format === 'png' ? 'still' : format === 'gif' ? 'gif' : 'audio');

function lastOf(row: ExportRowLean, edit: { docHash?: string; rev?: number }): LastExport {
  return {
    id: String(row._id), kind: row.kind ?? KIND_OF_FORMAT(row.format), format: row.format, ...(row.resolution ? { resolution: row.resolution } : {}),
    outdated: isOutdated(row, edit), readyAt: (row.readyAt ?? row.createdAt).toISOString(),
    ...(row.fps ? { fps: row.fps } : {}), ...(row.range ? { range: { from: row.range.from, to: row.range.to } } : {}), ...(typeof row.at === 'number' ? { at: row.at } : {}),
    ...(row.gifWidth ? { gifWidth: row.gifWidth } : {}), ...(row.preset ? { preset: row.preset } : {}), ...(row.chapters?.length ? { chapters: true } : {}),
  };
}

/** What one row says about its exports, from the aggregate's groups for that edit. */
export function exportSummary(edit: { docHash?: string; rev?: number }, ready?: SummaryGroup, active?: SummaryGroup): ExportSummary {
  const last = ready ? lastOf(ready.latest, edit) : undefined;
  const rendering = active && active.n > 0
    ? { count: active.n, progress: Math.min(1, Math.max(0, active.latest.progress ?? 0)), ...(typeof active.latest.etaSec === 'number' ? { etaSec: active.latest.etaSec } : {}) }
    : undefined;
  const state: ExportState = rendering ? 'rendering' : !last ? 'none' : last.outdated ? 'outdated' : 'ready';
  return { state, ready: ready?.n ?? 0, ...(last ? { last } : {}), ...(rendering ? { rendering } : {}) };
}

/** The facets as lookups by edit id. */
export function summariesBy(facets: SummaryFacets | undefined): { ready: Map<string, SummaryGroup>; active: Map<string, SummaryGroup> } {
  return {
    ready: new Map((facets?.ready ?? []).map((g) => [String(g._id), g])),
    active: new Map((facets?.active ?? []).map((g) => [String(g._id), g])),
  };
}

/** The key the Library uses for a take's page (controllers/libraryController.ts itemKey). */
export const libraryKeyOf = (take: { _id: Id; sessionId?: Id }): string => (take.sessionId ? String(take.sessionId) : `rec-${take._id}`);
