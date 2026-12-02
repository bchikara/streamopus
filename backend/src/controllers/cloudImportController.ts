import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { OPEN_IMPORT_STATES, UrlImport, type UrlImportSource } from '../models/UrlImport';
import { canUploadTo } from '../services/sessionAccess';
import { looksLikeToken, parseDrivePicks, parseDropboxPicks, pickerAppId, type CloudPick, type CloudSource } from '../services/urlImport/cloudSources';
import { importCapBytes } from '../services/urlImport/runImport';
import { enqueueUrlImport } from '../queues/urlImportQueue';
import { seal } from '../utils/secretBox';
import { logger } from '../utils/logger';
import { comingSoon } from '../utils/comingSoon';
import { importView, MAX_OPEN, type ImportLean } from './urlImportController';

/**
 * Add recordings > From Google Drive / From Dropbox (services/urlImport/cloudSources.ts).
 * GET says which pickers have their keys (the Drive API key and client id are
 * public browser values); POST takes the picked files and queues one import
 * per file through the same job as a pasted link, so the size cap per plan,
 * progress, cancel, file checks and processing are shared.
 */

/** GET /api/imports/cloud */
export function cloudImportConfig(_req: Request, res: Response): void {
  const appId = pickerAppId(env.GOOGLE_CLIENT_ID);
  const drive = env.GOOGLE_PICKER_API_KEY && env.GOOGLE_CLIENT_ID && appId
    ? { apiKey: env.GOOGLE_PICKER_API_KEY, clientId: env.GOOGLE_CLIENT_ID, appId }
    : null;
  const dropbox = env.DROPBOX_APP_KEY ? { appKey: env.DROPBOX_APP_KEY } : null;
  res.json({ success: true, drive, dropbox });
}

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(n >= 1024 ** 3 ? 1 : 2)} GB`;

const NOT_SET_UP: Record<CloudSource, string> = {
  drive: comingSoon('Importing from Google Drive'),
  dropbox: comingSoon('Importing from Dropbox'),
};

interface StartBody { projectId?: unknown; source?: unknown; files?: unknown; accessToken?: unknown }

/** Checks the request; the parsed picks or the answer to send. */
function readBody(body: StartBody): { source: CloudSource; picks: CloudPick[]; token: string | null } | { status: number; message: string } {
  const source = body.source;
  if (source !== 'drive' && source !== 'dropbox') return { status: 400, message: 'Choose Google Drive or Dropbox.' };
  if (source === 'drive' && !(env.GOOGLE_PICKER_API_KEY && env.GOOGLE_CLIENT_ID)) return { status: 503, message: NOT_SET_UP.drive };
  if (source === 'dropbox' && !env.DROPBOX_APP_KEY) return { status: 503, message: NOT_SET_UP.dropbox };
  if (source === 'drive' && !looksLikeToken(body.accessToken)) return { status: 400, message: 'Google sign-in did not finish. Choose the files again.' };
  const verdict = source === 'drive' ? parseDrivePicks(body.files) : parseDropboxPicks(body.files, env.URL_IMPORT_ALLOW_PRIVATE);
  if (!verdict.ok) return { status: 400, message: verdict.message };
  return { source, picks: verdict.picks, token: source === 'drive' ? (body.accessToken as string) : null };
}

/** One row per picked file; a file already known to be over the cap is a failed row at once, with the reason. */
async function makeRows(userId: string, projectId: string, source: UrlImportSource, picks: CloudPick[], token: string | null) {
  const maxBytes = await importCapBytes(userId);
  const sealed = token ? seal(token, 'platform-tokens') : undefined;
  const rows: Array<ReturnType<typeof importView>> = [];
  for (const p of picks) {
    const host = new URL(p.url).hostname;
    const tooBig = p.declaredBytes !== null && p.declaredBytes > maxBytes;
    const doc = await UrlImport.create({
      userId, projectId, source, url: p.url, host, name: p.name, maxBytes,
      ...(tooBig
        ? { state: 'failed', error: `That file is ${gb(p.declaredBytes as number)}; imports can be up to ${gb(maxBytes)} on your plan.` }
        : sealed ? { driveToken: sealed } : {}),
    });
    if (!tooBig) await enqueueUrlImport(String(doc._id));
    rows.push(importView(doc.toObject() as ImportLean));
  }
  return rows;
}

/** POST /api/imports/cloud {projectId, source: 'drive'|'dropbox', files, accessToken?} */
export async function startCloudImport(req: Request, res: Response): Promise<void> {
  try {
    const userId = String(req.user?.userId);
    const body = req.body as StartBody;
    const projectId = body.projectId;
    if (typeof projectId !== 'string' || !mongoose.Types.ObjectId.isValid(projectId) || !(await canUploadTo(userId, projectId, undefined))) {
      res.status(403).json({ success: false, message: 'You cannot add files to this show.' }); return;
    }
    const read = readBody(body);
    if ('status' in read) { res.status(read.status).json({ success: false, message: read.message, ...(read.status === 503 ? { code: 'not-set-up' } : {}) }); return; }
    const open = await UrlImport.countDocuments({ userId, state: { $in: OPEN_IMPORT_STATES } });
    if (open + read.picks.length > MAX_OPEN) {
      const room = Math.max(0, MAX_OPEN - open);
      res.status(429).json({ success: false, message: room ? `Only ${room} more ${room === 1 ? 'import' : 'imports'} can start now. Choose fewer files, or wait for some to finish.` : `${MAX_OPEN} imports are already on their way. Wait for one to finish.` });
      return;
    }
    const imports = await makeRows(userId, projectId, read.source, read.picks, read.token);
    logger.info('Cloud import started', { source: read.source, files: imports.length });
    res.status(202).json({ success: true, imports });
  } catch (e) {
    logger.error('Cloud import start failed', e as Error);
    res.status(500).json({ success: false, message: 'The import could not start. Try again.' });
  }
}
