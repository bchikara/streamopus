import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { UrlImport } from '../models/UrlImport';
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

/** At most this many imports waiting or running per person. */
const MAX_OPEN = 5;

interface ImportLean { _id: unknown; name: string; host: string; state: string; bytes?: number; total?: number; error?: string; recordingId?: unknown; createdAt: Date }

const view = (d: ImportLean) => ({
  id: String(d._id), name: d.name, host: d.host, state: d.state, bytes: d.bytes ?? 0, total: d.total ?? null,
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
    const open = await UrlImport.countDocuments({ userId, state: { $in: ['queued', 'downloading', 'reading'] } });
    if (open >= MAX_OPEN) { res.status(429).json({ success: false, message: `${MAX_OPEN} imports are already on their way. Wait for one to finish.` }); return; }
    const doc = await UrlImport.create({ userId, projectId, url: verdict.url, host: new URL(verdict.url).hostname, name: verdict.name, maxBytes: await importCapBytes(userId) });
    await enqueueUrlImport(String(doc._id));
    res.status(202).json({ success: true, import: view(doc.toObject() as ImportLean) });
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
    res.json({ success: true, import: view(doc) });
  } catch (e) {
    logger.error('Url import status failed', e as Error);
    res.status(500).json({ success: false, message: 'Could not read the import.' });
  }
}
