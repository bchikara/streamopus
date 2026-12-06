import mongoose from 'mongoose';
import { ContentExport, type IContentExport } from '../../models/ContentExport';
import { currentWorkspace, isPersonal } from '../workspaceAccess';
import { deleteObject, getPresignedDownloadUrl } from '../r2Service';
import { LINK_SECONDS, canExport, partName, type ExportScope } from '../../utils/contentExportRules';
import { logger } from '../../utils/logger';

/**
 * The content export's rows: asking for one, the list Settings shows,
 * signing one download, and removing stored parts when they expire or the
 * account goes. Every read is by the caller's own user id, so another
 * person's export is never found (404), whatever id is sent.
 */

type Id = mongoose.Types.ObjectId;
type Row = Pick<IContentExport, 'scope' | 'workspaceName' | 'status' | 'progress' | 'parts' | 'links' | 'totals' | 'error' | 'readyAt' | 'expiresAt' | 'createdAt'> & { _id: Id; userId: Id };

export type RequestResult = { ok: true; id: string } | { ok: false; status: 403 | 409; code: string; message: string };

/** Starts an export of the person's own content, or (owner only) of the workspace they are in. One at a time per person. */
export async function requestExport(userId: string, scope: ExportScope): Promise<RequestResult> {
  const { ws, role } = await currentWorkspace(userId);
  if (scope === 'workspace' && (isPersonal(ws) || !canExport(scope, role))) {
    return { ok: false, status: 403, code: 'owner-only', message: 'Only the owner of a team workspace can download all of it. You can download everything you made.' };
  }
  try {
    const row = await ContentExport.create({
      userId: new mongoose.Types.ObjectId(userId), scope, status: 'queued',
      ...(scope === 'workspace' ? { workspaceId: ws._id, workspaceName: ws.name } : {}),
    });
    return { ok: true, id: String(row._id) };
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return { ok: false, status: 409, code: 'running', message: 'A download is already being prepared. We will email you when it is ready.' };
    throw error;
  }
}

export interface ExportView {
  id: string; scope: ExportScope; workspace: string | null; status: string; progress: { done: number; total: number } | null;
  parts: Array<{ n: number; name: string; sizeBytes: number; files: number }>; links: Array<{ n: number; path: string; sizeBytes: number }>;
  totals: { files: number; bytes: number; recordings: number; missing: number } | null; error: string | null;
  createdAt: string; readyAt: string | null; expiresAt: string | null;
}

export function viewOf(r: Row): ExportView {
  const total = r.parts.length;
  return {
    id: String(r._id), scope: r.scope, workspace: r.workspaceName ?? null, status: r.status,
    progress: r.progress?.total ? { done: r.progress.done ?? 0, total: r.progress.total } : null,
    parts: r.status === 'ready' ? r.parts.map((p) => ({ n: p.n, name: partName(r.createdAt, p.n, total), sizeBytes: p.sizeBytes, files: p.files })) : [],
    links: r.status === 'ready' ? r.links.map((l) => ({ n: l.n, path: l.path, sizeBytes: l.sizeBytes })) : [],
    totals: r.totals ?? null, error: r.error ?? null, createdAt: r.createdAt.toISOString(),
    readyAt: r.readyAt?.toISOString() ?? null, expiresAt: r.expiresAt?.toISOString() ?? null,
  };
}

/** The person's last five exports, newest first (never anyone else's). */
export async function listExports(userId: string): Promise<ExportView[]> {
  const rows = await ContentExport.find({ userId: new mongoose.Types.ObjectId(userId) }).sort({ createdAt: -1 }).limit(5).lean<Row[]>();
  return rows.map(viewOf);
}

/**
 * A 10-minute link to one part (`what` 'part') or one large file ('link') of
 * the caller's own ready, unexpired export; null otherwise. The stored key is
 * read from the row, never from the request.
 */
export async function signedDownload(userId: string, exportId: string, what: 'part' | 'link', n: number, now = new Date()): Promise<string | null> {
  if (!mongoose.Types.ObjectId.isValid(exportId) || !Number.isInteger(n) || n < 1) return null;
  const row = await ContentExport.findOne({ _id: exportId, userId: new mongoose.Types.ObjectId(userId), status: 'ready', expiresAt: { $gt: now } }).lean<Row | null>();
  if (!row) return null;
  if (what === 'part') {
    const part = row.parts.find((p) => p.n === n);
    return part ? getPresignedDownloadUrl(part.key, LINK_SECONDS, partName(row.createdAt, n, row.parts.length)) : null;
  }
  const link = row.links.find((l) => l.n === n);
  return link ? getPresignedDownloadUrl(link.key, LINK_SECONDS, link.path.split('/').pop()) : null;
}

async function removeParts(rows: Array<{ _id: Id; parts: Array<{ key: string }> }>): Promise<void> {
  for (const r of rows) for (const p of r.parts) {
    if (p.key.startsWith('uploads/content-exports/') && !(await deleteObject(p.key))) logger.warn('Content export part not deleted', { id: String(r._id) });
  }
}

/** Stored parts of exports past their date are removed (large-file links point at originals, which stay). Also fails builds that stalled. */
export async function expireExports(now = new Date()): Promise<{ expired: number; stalled: number }> {
  const rows = await ContentExport.find({ status: 'ready', expiresAt: { $lte: now } }).select('parts').limit(200).lean<Array<{ _id: Id; parts: Array<{ key: string }> }>>();
  await removeParts(rows);
  if (rows.length) {
    await ContentExport.updateMany({ _id: { $in: rows.map((r) => r._id) }, status: 'ready' }, { $set: { status: 'expired', parts: [], links: [], purgeAt: new Date(now.getTime() + 30 * 86_400_000) } });
  }
  const stalled = await ContentExport.updateMany({ status: 'building', heartbeatAt: { $lt: new Date(now.getTime() - 2 * 3600_000) } }, { $set: { status: 'failed', error: 'The download could not be finished. Try again.' }, $unset: { claim: '' } });
  return { expired: rows.length, stalled: stalled.modifiedCount };
}

/** Account deletion: every export of the account with its stored parts, at once. */
export async function deleteExportsOf(userId: Id): Promise<void> {
  const rows = await ContentExport.find({ userId }).select('parts').lean<Array<{ _id: Id; parts: Array<{ key: string }> }>>();
  await removeParts(rows);
  await ContentExport.deleteMany({ userId });
}
