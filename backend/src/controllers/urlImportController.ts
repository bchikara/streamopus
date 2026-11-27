import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { OPEN_IMPORT_STATES, UrlImport } from '../models/UrlImport';
import { canUploadTo } from '../services/sessionAccess';
import { classifyImportUrl } from '../services/urlImport/urlClassify';
import { importCapBytes } from '../services/urlImport/runImport';
import { enqueueUrlImport } from '../queues/urlImportQueue';
import { logger } from '../utils/logger';

/**
 * Add recordings > From a link. POST checks the link (a YouTube or Vimeo page
 * is refused with a plain reason, services/urlImport/urlClassify.ts) and
 * queues the download; GET is polled by the dialog for progress.
 */

/** At most this many imports (links, Google Drive and Dropbox together) waiting or running per person. */
export const MAX_OPEN = 10;

export interface ImportLean { _id: unknown; source?: string; name: string; host: string; state: string; bytes?: number; total?: number; error?: string; recordingId?: unknown; createdAt: Date }

export const importView = (d: ImportLean) => ({
  id: String(d._id), source: d.source ?? 'link', name: d.name, host: d.host, state: d.state, bytes: d.bytes ?? 0, total: d.total ?? null,
  ...(d.error ? { error: d.error } : {}), ...(d.recordingId ? { recordingId: String(d.recordingId) } : {}),
});

/** POST /api/imports/url {projectId, url} */
export async function startUrlImport(req: Request, res: Response): Promise<void> {
  try {
    const userId = String(req.user?.userId);
    const { projectId, url } = req.body as { projectId?: unknown; url?: unknown };
    if (typeof projectId !== 'string' || !mongoose.Types.ObjectId.isValid(projectId) || !(await canUploadTo(userId, projectId, undefined))) {
      res.status(403).json({ success: false, message: 'You cannot add files to this show.' }); return;
    }
    const verdict = classifyImportUrl(url);
    if (verdict.kind === 'page') { res.status(422).json({ success: false, message: verdict.message, page: verdict.site }); return; }
    if (verdict.kind === 'invalid') { res.status(400).json({ success: false, message: verdict.message }); return; }
    const open = await UrlImport.countDocuments({ userId, state: { $in: OPEN_IMPORT_STATES } });
    if (open >= MAX_OPEN) { res.status(429).json({ success: false, message: `${MAX_OPEN} imports are already on their way. Wait for one to finish.` }); return; }
    const doc = await UrlImport.create({ userId, projectId, url: verdict.url, host: new URL(verdict.url).hostname, name: verdict.name, maxBytes: await importCapBytes(userId) });
    await enqueueUrlImport(String(doc._id));
    res.status(202).json({ success: true, import: importView(doc.toObject() as ImportLean) });
  } catch (e) {
    logger.error('Url import start failed', e as Error);
    res.status(500).json({ success: false, message: 'The import could not start. Try again.' });
  }
}

/** GET /api/imports/url/:id */
export async function urlImportStatus(req: Request, res: Response): Promise<void> {
  try {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const doc = await UrlImport.findOne({ _id: id, userId: req.user?.userId }).lean<ImportLean | null>();
    if (!doc) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.json({ success: true, import: importView(doc) });
  } catch (e) {
    logger.error('Url import status failed', e as Error);
    res.status(500).json({ success: false, message: 'Could not read the import.' });
  }
}

/** POST /api/imports/url/:id/cancel: stops an import still waiting or downloading (links, Google Drive, Dropbox). */
export async function cancelUrlImport(req: Request, res: Response): Promise<void> {
  try {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const doc = await UrlImport.findOneAndUpdate(
      { _id: id, userId: req.user?.userId, state: { $in: ['queued', 'downloading'] } },
      { $set: { state: 'cancelled' }, $unset: { driveToken: 1, error: 1 } },
      { new: true },
    ).lean<ImportLean | null>();
    if (doc) { res.json({ success: true, import: importView(doc) }); return; }
    const mine = await UrlImport.findOne({ _id: id, userId: req.user?.userId }).lean<ImportLean | null>();
    if (!mine) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.status(409).json({ success: false, message: mine.state === 'reading' ? 'The file is already in and being read; it cannot be stopped now.' : 'This import has already finished.', import: importView(mine) });
  } catch (e) {
    logger.error('Import cancel failed', e as Error);
    res.status(500).json({ success: false, message: 'Could not cancel the import. Try again.' });
  }
}
