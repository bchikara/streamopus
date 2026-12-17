import mongoose from 'mongoose';
import { LmsPackage, type ILmsPackage } from '../../models/LmsPackage';
import { deleteObject } from '../r2Service';
import { daysFrom, MAX_PACKAGES_PER_SOURCE, type LmsOptions } from '../../utils/lmsRules';
import { logger } from '../../utils/logger';
import type { LmsSource } from './source';

/**
 * Package rows (adv-scorm-lms): what the export sheet and the webinar page
 * show, making a row, and every way one ends. Deleting a package, its
 * export, its webinar or the account removes the zip and stops the link.
 */

type Id = mongoose.Types.ObjectId;

export interface LmsPackageView {
  id: string; title: string; version: 'scorm12' | 'scorm2004'; mode: 'embedded' | 'streamed'; passPercent: number;
  quiz: boolean; quizQuestions: number; status: 'queued' | 'building' | 'ready' | 'failed' | 'expired'; error?: string;
  fileName?: string; sizeBytes?: number; createdAt: string; readyAt?: string; zipExpiresAt?: string;
  /** A streamed package's link: until when, and whether it was stopped. */
  stream?: { until?: string; revoked: boolean; active: boolean };
}

type Row = Pick<ILmsPackage, 'title' | 'version' | 'mode' | 'passPercent' | 'quiz' | 'quizQuestions' | 'status' | 'error' | 'fileName' | 'sizeBytes' | 'createdAt' | 'readyAt' | 'zipExpiresAt' | 'streamUntil' | 'revokedAt' | 'key'> & { _id: unknown };

const iso = (d?: Date) => (d ? new Date(d).toISOString() : undefined);

export function viewOf(r: Row, now = new Date()): LmsPackageView {
  const zipGone = r.status === 'ready' && !r.key;
  const live = r.mode === 'streamed' && r.status === 'ready' && !r.revokedAt && Boolean(r.streamUntil && r.streamUntil > now);
  return {
    id: String(r._id), title: r.title, version: r.version, mode: r.mode, passPercent: r.passPercent, quiz: r.quiz, quizQuestions: r.quizQuestions ?? 0,
    status: zipGone ? 'expired' : r.status, ...(r.error ? { error: r.error } : {}), ...(r.fileName ? { fileName: r.fileName } : {}),
    ...(r.sizeBytes !== undefined ? { sizeBytes: r.sizeBytes } : {}), createdAt: new Date(r.createdAt).toISOString(),
    ...(r.readyAt ? { readyAt: iso(r.readyAt) } : {}), ...(r.zipExpiresAt && !zipGone ? { zipExpiresAt: iso(r.zipExpiresAt) } : {}),
    ...(r.mode === 'streamed' ? { stream: { ...(r.streamUntil ? { until: iso(r.streamUntil) } : {}), revoked: Boolean(r.revokedAt), active: live } } : {}),
  };
}

const VIEW_FIELDS = 'title version mode passPercent quiz quizQuestions status error fileName sizeBytes createdAt readyAt zipExpiresAt streamUntil revokedAt key';

export async function listPackages(filter: Record<string, unknown>): Promise<LmsPackageView[]> {
  const rows = await LmsPackage.find(filter).sort({ createdAt: -1 }).limit(MAX_PACKAGES_PER_SOURCE).select(VIEW_FIELDS).lean<Row[]>();
  return rows.map((r) => viewOf(r));
}

/** Packages still held (zip kept or link alive) for this source; the cap counts these. */
export const heldCount = (filter: Record<string, unknown>): Promise<number> =>
  LmsPackage.countDocuments({ ...filter, $or: [{ status: { $in: ['queued', 'building'] } }, { key: { $exists: true } }, { streamUntil: { $gt: new Date() }, revokedAt: { $exists: false } }] });

export async function createPackageRow(userId: string, source: LmsSource, o: LmsOptions, title: string, streamBase: string): Promise<ILmsPackage> {
  return LmsPackage.create({
    userId, projectId: source.projectId || undefined, source: source.kind,
    exportId: source.kind === 'export' ? source.exportId : null, webinarId: source.webinarId, sessionId: source.sessionId,
    recordingId: source.recordingId, editId: source.editId, title, version: o.version, mode: o.mode, passPercent: o.passPercent, quiz: o.quiz,
    ...(o.mode === 'streamed' ? { streamBase, streamDays: o.streamDays } : {}),
  });
}

/** When the row may go: 30 days after both its zip and its link ended. */
const purgeAfter = (r: Pick<ILmsPackage, 'zipExpiresAt' | 'streamUntil' | 'revokedAt' | 'mode'>, now: Date): Date => {
  const linkEnd = r.mode === 'streamed' ? (r.revokedAt ?? r.streamUntil ?? now) : now;
  const zipEnd = r.zipExpiresAt ?? now;
  return daysFrom(new Date(Math.max(linkEnd.getTime(), zipEnd.getTime(), now.getTime())), 30);
};

/** Stops a streamed package's link at once; the zip stays downloadable until it expires. */
export async function revokePackage(id: Id | string, now = new Date()): Promise<void> {
  const r = await LmsPackage.findOneAndUpdate({ _id: id, revokedAt: { $exists: false } }, { $set: { revokedAt: now } }, { new: true });
  if (r) await LmsPackage.updateOne({ _id: id }, { $set: { purgeAt: purgeAfter(r, now) }, $unset: { streamHash: '', streamKey: '' } });
}

/** Deletes packages and their stored zips (a package, an export's, a webinar's, an account's). */
export async function purgePackages(filter: Record<string, unknown>): Promise<number> {
  const rows = await LmsPackage.find(filter).select('key').lean<Array<{ _id: Id; key?: string }>>();
  for (const r of rows) if (r.key && !(await deleteObject(r.key))) logger.warn('LMS package zip not deleted', { id: String(r._id) });
  if (rows.length) await LmsPackage.deleteMany({ _id: { $in: rows.map((r) => r._id) } });
  return rows.length;
}

/** Hourly: zips past their days are deleted (the row and any live link stay); builds stalled for a day are failed. */
export async function expirePackages(now = new Date()): Promise<number> {
  const rows = await LmsPackage.find({ status: 'ready', key: { $exists: true }, zipExpiresAt: { $lte: now } }).select('key zipExpiresAt streamUntil revokedAt mode').lean<Array<ILmsPackage & { _id: Id }>>();
  for (const r of rows) {
    if (r.key && !(await deleteObject(r.key))) { logger.warn('LMS package zip not deleted', { id: String(r._id) }); continue; }
    await LmsPackage.updateOne({ _id: r._id }, { $unset: { key: '' }, $set: { purgeAt: purgeAfter(r, now) } });
  }
  await LmsPackage.updateMany({ status: { $in: ['queued', 'building'] }, createdAt: { $lt: daysFrom(now, -1) } }, { $set: { status: 'failed', error: 'The package could not be made. Try again.', purgeAt: daysFrom(now, 30) }, $unset: { claim: '' } });
  return rows.length;
}
