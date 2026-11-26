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
import { defaultPolicy, ImportError, openSafe, saveBody } from './safeFetch';

/**
 * The import job (queues/urlImportQueue.ts): download the file safely
 * (safeFetch.ts) to a temporary file, read it with ffprobe like every added
 * file, store it, and make it a recording of the show through the same
 * service as uploads (createRecordingFromFile), tagged as from a link.
 * Progress and a plain reason on failure go on the UrlImport row.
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

async function download(doc: IUrlImport, file: string): Promise<number> {
  const policy = defaultPolicy(doc.maxBytes, env.URL_IMPORT_ALLOW_PRIVATE);
  const abort = new AbortController();
  try {
    const { res } = await openSafe(doc.url, policy, abort.signal);
    let last = 0;
    return await saveBody(res, file, policy, (bytes, total) => {
      if (Date.now() - last < PROGRESS_EVERY_MS) return;
      last = Date.now();
      void UrlImport.updateOne({ _id: doc._id }, { $set: { bytes, ...(total ? { total } : {}) } }).catch(() => undefined);
    });
  } finally {
    abort.abort();
  }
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
  const recording = await createRecordingFromFile({ userId, projectId: String(doc.projectId), name: doc.name, size, r2Key: key, probe, origin: 'link' });
  return String(recording._id);
}

export async function runUrlImport(importId: string): Promise<void> {
  const doc = await UrlImport.findById(importId);
  if (!doc || doc.state === 'done') return;
  const file = path.join(os.tmpdir(), `cue-import-${String(doc._id)}`);
  try {
    await UrlImport.updateOne({ _id: doc._id }, { $set: { state: 'downloading', bytes: 0 }, $unset: { error: 1 } });
    const size = await download(doc, file);
    await UrlImport.updateOne({ _id: doc._id }, { $set: { state: 'reading', bytes: size, total: size } });
    const recordingId = await store(doc, file, size);
    await UrlImport.updateOne({ _id: doc._id }, { $set: { state: 'done', recordingId } });
    logger.info('Imported a file from a link', { importId, host: doc.host, bytes: size, recordingId });
  } catch (e) {
    const message = e instanceof ImportError ? e.message : 'The file could not be imported. Try again.';
    if (!(e instanceof ImportError)) logger.error('Import from a link failed', { importId, error: (e as Error).message });
    else logger.warn('Import from a link refused', { importId, host: doc.host, code: e.code });
    await UrlImport.updateOne({ _id: doc._id }, { $set: { state: 'failed', error: message.slice(0, 500) } });
  } finally {
    await fs.rm(file, { force: true }).catch(() => undefined);
  }
}

/** A job that died with the process: marked failed so the dialog stops waiting. */
export async function importGaveUp(importId: string, reason: string): Promise<void> {
  await UrlImport.updateOne({ _id: importId, state: { $nin: ['done', 'failed'] } }, { $set: { state: 'failed', error: 'The import stopped. Try again.' } });
  logger.warn('Import from a link gave up', { importId, reason });
}
