import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { env } from '../../config/env';
import { UrlImport, type IUrlImport } from '../../models/UrlImport';
import { admitFile } from '../media/admit';
import type { MediaProbe } from '../media/probe';
import { putFileStreamed } from '../r2Service';
import { createRecordingFromFile } from '../uploadRecordingService';
import { planFor, refuseStorage } from '../usage';
import { logger } from '../../utils/logger';
import { open as unseal } from '../../utils/secretBox';
import { cloudPolicy } from './cloudSources';
import { ImportError, openSafe, saveBody } from './safeFetch';

/**
 * The import job (queues/urlImportQueue.ts): download the file safely
 * (safeFetch.ts) to a temporary file, read it with ffprobe like every added
 * file, store it, and make it a recording of the show through the same
 * service as uploads (createRecordingFromFile), tagged as from a link.
 * Progress and a plain reason on failure go on the UrlImport row.
 * The same job serves Google Drive and Dropbox picks (cloudSources.ts): their
 * downloads may only go to those services' hosts, and a Drive file is fetched
 * with the person's short-lived token, removed from the row once the download
 * ends. Cancel (POST /api/imports/url/:id/cancel) flips the row to
 * 'cancelled'; the progress write notices within a second and stops.
 */

const PROGRESS_EVERY_MS = 1000;

/** The largest file this person may import from a link: their plan's cap, under the server's UPLOAD_MAX_GB. */
export async function importCapBytes(userId: string): Promise<number> {
  const plan = await planFor(userId);
  return Math.min(plan.urlImportGb, env.UPLOAD_MAX_GB) * 1024 ** 3;
}

const EXT: Array<[RegExp, string]> = [
  [/quicktime/, 'mov'], [/video\/mp4/, 'mp4'], [/audio\/mp4/, 'm4a'], [/webm/, 'webm'], [/matroska/, 'mkv'],
  [/mpeg/, 'mp3'], [/wav/, 'wav'], [/flac/, 'flac'], [/ogg/, 'ogg'], [/aac/, 'aac'], [/msvideo/, 'avi'],
];
const extOf = (p: MediaProbe): string => EXT.find(([re]) => re.test(p.mimeType))?.[1] ?? (p.kind === 'audio' ? 'm4a' : 'mp4');

/** Drive answers in its own words: an expired token or a file the picker did not grant. */
function driveReason(e: ImportError): ImportError {
  if (e.code !== 'http') return e;
  if (e.status === 401) return new ImportError('Google sign-in for this file ran out. Choose it again from Google Drive.', 'http', 401);
  if (e.status === 403 || e.status === 404) return new ImportError('Google Drive did not let Cue open this file. Choose it again from Google Drive.', 'http', e.status);
  return e;
}

function readToken(sealed: string | undefined): string | null {
  if (!sealed) return null;
  try { return unseal(sealed, 'platform-tokens'); } catch { return null; }
}

async function download(doc: IUrlImport, file: string): Promise<number> {
  const token = doc.source === 'drive' ? readToken(doc.driveToken) : null;
  if (doc.source === 'drive' && !token) throw new ImportError('Google sign-in for this file ran out. Choose it again from Google Drive.', 'http', 401);
  const policy = cloudPolicy(doc.source ?? 'link', doc.maxBytes, token, env.URL_IMPORT_ALLOW_PRIVATE);
  const abort = new AbortController();
  try {
    const { res } = await openSafe(doc.url, policy, abort.signal);
    let last = 0;
    return await saveBody(res, file, policy, (bytes, total) => {
      if (Date.now() - last < PROGRESS_EVERY_MS) return;
      last = Date.now();
      // Only while still downloading: a row someone cancelled matches nothing, and the download stops.
      void UrlImport.updateOne({ _id: doc._id, state: 'downloading' }, { $set: { bytes, ...(total ? { total } : {}) } })
        .then((r) => { if (r.matchedCount === 0) abort.abort(); })
        .catch(() => undefined);
    }, abort.signal);
  } catch (e) {
    throw doc.source === 'drive' && e instanceof ImportError ? driveReason(e) : e;
  } finally {
    abort.abort();
  }
}

const cancelled = () => new ImportError('The import was cancelled.', 'cancelled');

/** Moves the row on only while nobody cancelled it; throws 'cancelled' otherwise. */
async function advance(id: unknown, from: string[], set: Record<string, unknown>): Promise<void> {
  const r = await UrlImport.updateOne({ _id: id, state: { $in: from } }, { $set: set, $unset: { error: 1 } });
  if (r.matchedCount === 0) throw cancelled();
}

async function store(doc: IUrlImport, file: string, size: number): Promise<string> {
  const userId = String(doc.userId);
  const refused = await refuseStorage(userId, size);
  if (refused) throw new ImportError(refused, 'too-large');
  const admitted = await admitFile(file);
  if (!admitted.ok) throw new ImportError(admitted.message, 'not-media');
  const { probe } = admitted;
  const key = `uploads/${probe.kind}/${probe.kind}_${crypto.randomUUID()}.${extOf(probe)}`;
  await putFileStreamed(key, file, probe.mimeType);
  const recording = await createRecordingFromFile({ userId, projectId: String(doc.projectId), name: doc.name, size, r2Key: key, probe, origin: doc.source ?? 'link' });
  return String(recording._id);
}

export async function runUrlImport(importId: string): Promise<void> {
  const doc = await UrlImport.findById(importId).select('+driveToken');
  if (!doc || doc.state === 'done' || doc.state === 'cancelled') return;
  const file = path.join(os.tmpdir(), `cue-import-${String(doc._id)}`);
  const source = doc.source ?? 'link';
  try {
    await advance(doc._id, ['queued', 'downloading', 'reading', 'failed'], { state: 'downloading', bytes: 0 });
    const size = await download(doc, file);
    await UrlImport.updateOne({ _id: doc._id }, { $unset: { driveToken: 1 } });
    await advance(doc._id, ['downloading'], { state: 'reading', bytes: size, total: size });
    const recordingId = await store(doc, file, size);
    await UrlImport.updateOne({ _id: doc._id }, { $set: { state: 'done', recordingId } });
    logger.info('Imported a file', { importId, source, host: doc.host, bytes: size, recordingId });
  } catch (e) {
    if (e instanceof ImportError && e.code === 'cancelled') { logger.info('Import cancelled', { importId, source }); return; }
    const message = e instanceof ImportError ? e.message : 'The file could not be imported. Try again.';
    if (!(e instanceof ImportError)) logger.error('Import failed', { importId, source, error: (e as Error).message });
    else logger.warn('Import refused', { importId, source, host: doc.host, code: e.code });
    await UrlImport.updateOne({ _id: doc._id, state: { $ne: 'cancelled' } }, { $set: { state: 'failed', error: message.slice(0, 500) } });
  } finally {
    await UrlImport.updateOne({ _id: doc._id, driveToken: { $exists: true } }, { $unset: { driveToken: 1 } }).catch(() => undefined);
    await fs.rm(file, { force: true }).catch(() => undefined);
  }
}

/** A job that died with the process: marked failed so the dialog stops waiting. */
export async function importGaveUp(importId: string, reason: string): Promise<void> {
  await UrlImport.updateOne({ _id: importId, state: { $nin: ['done', 'failed', 'cancelled'] } }, { $set: { state: 'failed', error: 'The import stopped. Try again.' }, $unset: { driveToken: 1 } });
  logger.warn('Import from a link gave up', { importId, reason });
}
