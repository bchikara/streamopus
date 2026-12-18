import os from 'os';
import path from 'path';
import { mkdtemp, rm } from 'fs/promises';
import { randomUUID } from 'crypto';
import { LmsPackage, type ILmsPackage } from '../../models/LmsPackage';
import { deleteObject, getFile, getSmallObject, putFileStreamed } from '../r2Service';
import { cleanQuiz } from '../../utils/scormPlayer';
import { courseIdentifier, daysFrom, DEFAULT_STREAM_DAYS, embedVerdict, exportVerdict, newStreamToken, packageFileName, PACKAGE_KEEP_DAYS, streamUrlOf, streamVerdict } from '../../utils/lmsRules';
import { vttOf } from '../../utils/subtitleFile';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { sourceOfPackage } from './access';
import type { LmsSource } from './source';
import { writePackageFiles, zipPackage, type PackagePlan } from './packageFiles';

/**
 * Making one package (queues/lmsPackageQueue.ts): claim the row, read the
 * source again (it may have been deleted or made private since), write the
 * files to a fresh folder under TMPDIR, zip them one at a time
 * (utils/zipWriter.ts, stored, never in memory), check the manifest with the
 * same validator the checks use, store the zip at uploads/lms/<id>/, remove
 * the local copy. A streamed package's link token is minted here, written
 * into course files only, and stored as its hash.
 */

const STALL_MS = 30 * 60_000;
const CAPTIONS_MAX = 2 * 1024 * 1024;

async function claim(id: string, now = new Date()): Promise<string | null> {
  const token = randomUUID();
  const row = await LmsPackage.findOneAndUpdate(
    { _id: id, $or: [{ status: 'queued' }, { status: 'building', heartbeatAt: { $lt: new Date(now.getTime() - STALL_MS) } }] },
    { $set: { status: 'building', claim: token, heartbeatAt: now } }, { new: true },
  ).select('_id').lean();
  return row ? token : null;
}

async function captionsOf(source: LmsSource): Promise<string | null> {
  if (!source.captions) return null;
  if ('cues' in source.captions) return vttOf(source.captions.cues);
  const body = await getSmallObject(source.captions.key, CAPTIONS_MAX);
  return body ? body.toString('utf8') : null;
}

const quizInside = (source: LmsSource, row: Pick<ILmsPackage, 'quiz'>): boolean => row.quiz && cleanQuiz(source.quiz).length > 0;

async function fail(id: string, token: string, message: string): Promise<void> {
  await LmsPackage.updateOne({ _id: id, claim: token }, { $set: { status: 'failed', error: message, purgeAt: daysFrom(new Date(), 30) }, $unset: { claim: '' } });
}

/** The reason this package cannot be made now, or null. */
function refusal(source: LmsSource, row: ILmsPackage): string | null {
  const gate = exportVerdict(source.privacy);
  if (!gate.ok) return gate.why;
  if (row.mode === 'streamed') { const v = streamVerdict(source.privacy); return v.ok ? null : v.why; }
  const size = embedVerdict(source.video.sizeBytes, env.LMS_PACKAGE_MAX_MB * 1024 * 1024);
  return size.ok ? null : size.why;
}

export async function buildLmsPackage(id: string): Promise<void> {
  const token = await claim(id);
  if (!token) return;
  const row = await LmsPackage.findById(id);
  if (!row) return;
  const found = await sourceOfPackage(row, String(row.userId), 'view');
  if (!found.ok) { await fail(id, token, found.status === 404 ? 'The video is gone.' : found.message); return; }
  const why = refusal(found.source, row);
  if (why) { await fail(id, token, why); return; }
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cue-lms-'));
  try {
    const stream = row.mode === 'streamed' ? newStreamToken() : null;
    const plan: PackagePlan = { version: row.version, title: row.title, passPercent: row.passPercent, quiz: row.quiz, videoSrc: stream ? streamUrlOf(row.streamBase ?? '', stream.token) : null };
    const files = await writePackageFiles(found.source, plan, dir, { captionsVtt: await captionsOf(found.source), fetchVideo: (to) => getFile(found.source.video.key, to) });
    const fileName = packageFileName(row.title, row.version);
    const zipPath = path.join(dir, 'package.zip');
    const inside = quizInside(found.source, row);
    const size = await zipPackage(files, courseIdentifier(id), plan, inside, zipPath);
    const key = `uploads/lms/${id}/${fileName}`;
    await putFileStreamed(key, zipPath, 'application/zip');
    const now = new Date();
    const streamFields = stream ? { streamHash: stream.hash, streamKey: found.source.video.key, streamUntil: daysFrom(now, row.streamDays ?? DEFAULT_STREAM_DAYS) } : {};
    const done = await LmsPackage.updateOne({ _id: id, claim: token, status: 'building' }, {
      $set: { status: 'ready', key, fileName, sizeBytes: size, readyAt: now, zipExpiresAt: daysFrom(now, PACKAGE_KEEP_DAYS), quizQuestions: inside ? cleanQuiz(found.source.quiz).length : 0, ...streamFields },
      $unset: { claim: '', error: '' },
    });
    // Deleted or retaken while it was being made: the stored zip belongs to nobody.
    if (done.matchedCount === 0) { logger.warn('LMS package finished after it stopped being ours', { id }); await deleteObject(key); }
  } catch (e) {
    logger.error('LMS package build failed', { id, error: (e as Error).message });
    await fail(id, token, 'The package could not be made. Try again, or ask support if it keeps failing.');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
