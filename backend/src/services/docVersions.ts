import { createHash } from 'crypto';
import mongoose from 'mongoose';
import { DocVersion, type DocVersionKind, type IDocVersion } from '../models/DocVersion';
import Workspace from '../models/Workspace';
import { describeChange } from '../utils/docVersionDiff';
import { versionsToThin } from '../utils/versionThin';
import { planFor } from './usage';
import { logger } from '../utils/logger';

/**
 * Version history of setups, posts and webinar pages (collab-versions;
 * models/DocVersion.ts). Figma's pattern: every saved change is kept as an
 * automatic version, with one person's saves inside GROUP_MS folded into
 * one (a scene editor saves every keystroke pause); named versions are
 * pinned. The first change of a document keeps how it was before as the
 * "Original". Restore (controllers/docVersionController.ts) writes the old
 * state back and keeps it as a NEW version, so history only grows.
 * Retention: the plan of the workspace's owner (config/plans.ts versionDays,
 * namedVersions). Nothing here ever fails the save that called it.
 */

export const GROUP_MS = 60_000;

type Id = mongoose.Types.ObjectId;
export interface DocRef { kind: DocVersionKind; docId: Id; workspaceId?: Id | null; ownerId: string }
interface KeepOptions { name?: string; auto: boolean; note?: 'original' | 'restored'; restoredFrom?: number; group?: boolean }
export interface Kept { id: string; seq: number; made: boolean }

export const snapshotHash = (snapshot: unknown): string => createHash('sha256').update(JSON.stringify(snapshot ?? null)).digest('hex');
const scope = (ref: DocRef) => ({ kind: ref.kind, docId: ref.docId });
const newestOf = (ref: DocRef, skip = 0) => DocVersion.findOne(scope(ref)).sort({ seq: -1 }).skip(skip).lean<IDocVersion | null>();

/** The plan that bounds this document's history: its workspace owner's, else its maker's. */
export async function planOfDoc(ref: Pick<DocRef, 'workspaceId' | 'ownerId'>) {
  const ws = ref.workspaceId ? await Workspace.findById(ref.workspaceId).select('ownerId').lean<{ ownerId: Id } | null>() : null;
  return planFor(String(ws?.ownerId ?? ref.ownerId));
}

/** Lets old automatic versions go by age and by the plan's days (named ones stay). */
export async function thinDoc(ref: DocRef): Promise<void> {
  const plan = await planOfDoc(ref);
  const rows = await DocVersion.find({ ...scope(ref), auto: true }).select('_id auto createdAt').lean<Array<{ _id: Id; auto: boolean; createdAt: Date }>>();
  const drop = versionsToThin(rows.map((r) => ({ id: String(r._id), auto: r.auto, at: r.createdAt.getTime() })), Date.now(), plan.versionDays);
  if (drop.length) await DocVersion.deleteMany({ _id: { $in: drop }, auto: true });
}

/** One person's run of saves folds into their newest automatic version while it is younger than GROUP_MS. */
function foldable(newest: IDocVersion, authorId: string, opts: KeepOptions): boolean {
  return Boolean(opts.auto && opts.group && newest.auto && !newest.note && !newest.name && String(newest.authorId) === authorId
    && Date.now() - newest.updatedAt.getTime() < GROUP_MS);
}

async function insert(ref: DocRef, data: Record<string, unknown>, seq: number): Promise<IDocVersion> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await DocVersion.create({ ...data, kind: ref.kind, docId: ref.docId, ...(ref.workspaceId ? { workspaceId: ref.workspaceId } : {}), seq: seq + attempt });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000 || attempt >= 4) throw error;
    }
  }
}

/** Keeps `snapshot` as a version. An automatic one equal to the newest version is not made (the newest is answered). */
export async function keepDocVersion(ref: DocRef, snapshot: unknown, authorId: string, opts: KeepOptions): Promise<Kept> {
  const hash = snapshotHash(snapshot);
  const newest = await newestOf(ref);
  if (opts.auto && newest && newest.hash === hash) return { id: String(newest._id), seq: newest.seq, made: false };
  if (newest && foldable(newest, authorId, opts)) {
    const before = await newestOf(ref, 1);
    const summary = describeChange(ref.kind, before?.snapshot ?? null, snapshot);
    await DocVersion.updateOne({ _id: newest._id }, { $set: { snapshot, hash, summary } });
    return { id: String(newest._id), seq: newest.seq, made: false };
  }
  const row = await insert(ref, {
    authorId, name: (opts.name ?? '').slice(0, 120), auto: opts.auto, snapshot, hash,
    summary: describeChange(ref.kind, newest?.snapshot ?? null, snapshot),
    ...(opts.note ? { note: opts.note } : {}), ...(opts.restoredFrom ? { restoredFrom: opts.restoredFrom } : {}),
  }, (newest?.seq ?? 0) + 1);
  if (opts.auto) await thinDoc(ref);
  return { id: String(row._id), seq: row.seq, made: true };
}

/**
 * After a save: a document's first change keeps how it was as the Original,
 * then the saved state is kept (folded into the person's run of saves).
 */
export async function versionAfterChange(ref: DocRef, before: unknown, after: unknown, authorId: string): Promise<void> {
  try {
    if (snapshotHash(before) === snapshotHash(after)) return;
    if (!(await DocVersion.exists(scope(ref)))) await keepDocVersion(ref, before, authorId, { auto: true, note: 'original' });
    await keepDocVersion(ref, after, authorId, { auto: true, group: true });
  } catch (error) {
    logger.warn('Version not kept', { kind: ref.kind, docId: String(ref.docId), error: (error as Error).message });
  }
}

/** Removes the history of documents (deleted setups, posts, webinars). */
export async function deleteDocVersions(kind: DocVersionKind, docIds: unknown[]): Promise<void> {
  if (docIds.length) await DocVersion.deleteMany({ kind, docId: { $in: docIds } });
}
