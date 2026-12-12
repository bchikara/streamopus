import Queue from 'bull';
import { QuoteCard, type IQuoteCard } from '../models/QuoteCard';
import { audiogramSound } from '../services/audiogramSource';
import { cardPictures, takeLines, wordTimes, type TakeRef } from '../services/quoteSource';
import { renderQuoteVideo } from '../services/quoteRenderService';
import { renderTimeoutMs } from '../services/clipRenderService';
import { R2FileManager, deleteObject } from '../services/r2Service';
import { getIOSafe } from '../services/socketService';
import { Recording } from '../models/Project';
import { quoteLook, videoRange } from '../utils/quoteCardRules';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';
import { startAttempt, type JobAttempt } from '../services/jobAttempt';

/**
 * Makes the short video of a quote card: the line's sound (the studio's
 * program file, else every voice mixed, as audiograms do) under the card,
 * each word lighting up as it is said (services/quoteRenderService). Asked
 * for by the person from the Moments tab; nothing is made on its own.
 */

export interface QuoteVideoJob { cardId: string; userId: string }

export const quoteVideoQueue = new Queue<QuoteVideoJob>('quote-video', {
  redis: redisOptions(),
});
const watch = monitorQueue(quoteVideoQueue);

function emit(userId: string, event: string, data: unknown): void {
  const io = getIOSafe();
  if (!io) return;
  try { io.to(`user:${userId}`).emit(event, data); } catch { /* socket not initialised (worker-only boot) */ }
}

async function pullSound(recordingId: string, temp: string[]): Promise<string[]> {
  const sound = await audiogramSound(recordingId);
  if (!sound.s3Keys.length) throw new Error('This take has no sound yet');
  const paths: string[] = [];
  for (const key of sound.s3Keys) {
    const local = await R2FileManager.downloadFromR2(key);
    temp.push(local);
    paths.push(local);
  }
  return paths;
}

async function makeVideo(card: IQuoteCard, temp: string[], onProgress: (f: number) => void): Promise<{ key: string; size: number; width: number; height: number }> {
  const take = await Recording.findById(card.recordingId).select('projectId tempRecordingId duration').lean<TakeRef>();
  if (!take) throw new Error('The take is gone');
  const [voices, lines, pictures] = await Promise.all([
    pullSound(String(card.recordingId), temp), takeLines(String(card.recordingId)), cardPictures(String(card.userId), take, card.style, card.speaker),
  ]);
  const range = videoRange(card.startSec, card.endSec, take.duration ?? 0);
  const out = await renderQuoteVideo({
    style: card.style, words: { text: card.text, speaker: card.speaker, show: card.show },
    picturePath: pictures.picture, logoPath: pictures.logo, voicePaths: voices, ...range,
    times: wordTimes(lines.words, card.startSec, card.endSec).map((w) => ({ start: w.start + (card.startSec - range.startSec), end: w.end + (card.startSec - range.startSec) })),
    onProgress,
  });
  temp.push(out.outputPath);
  const { key } = await R2FileManager.uploadToR2(out.outputPath, 'video');
  return { key, size: out.size, width: out.width, height: out.height };
}

/** One run: writes the card only while the run has not timed out (services/jobAttempt.ts). */
async function makeOnce(job: Queue.Job<QuoteVideoJob>, attempt: JobAttempt): Promise<{ success: boolean; reason?: string }> {
  const { cardId, userId } = job.data;
  const card = await QuoteCard.findById(cardId);
  if (!card) return { success: false, reason: 'no-card' };
  const temp: string[] = [];
  const old = card.video.file?.s3Key;
  let last = 0;
  const onProgress = (f: number): void => {
    if (!attempt.current() || Date.now() - last < 1500) return;
    last = Date.now();
    void QuoteCard.updateOne({ _id: cardId }, { $set: { 'video.progress': Math.round(f * 100) / 100 } }).catch(() => undefined);
  };
  try {
    const made = await makeVideo(card, temp, onProgress);
    if (!attempt.current()) {
      // Timed out: the retry (or the failure already written) owns the card; this file goes.
      await deleteObject(made.key);
      return { success: false, reason: 'superseded' };
    }
    await QuoteCard.updateOne({ _id: cardId }, {
      $set: { video: { status: 'ready', file: { s3Key: made.key, size: made.size, width: made.width, height: made.height, look: quoteLook(card) } } },
    });
    if (old && old !== made.key) await deleteObject(old);
    emit(userId, 'quote-video-ready', { cardId });
    logger.info('Quote video made', { cardId, bytes: made.size });
    return { success: true };
  } finally {
    for (const f of temp) await R2FileManager.deleteTempFile(f);
  }
}

workOn(quoteVideoQueue).process(watch(async (job) => {
  // Each run is stopped at the job's timeout; only the last run marks the card failed (read at its start).
  const attempt = startAttempt(job);
  try {
    return await attempt.run(() => makeOnce(job, attempt));
  } catch (error) {
    const message = (error as Error).message;
    if (attempt.final) await QuoteCard.updateOne({ _id: job.data.cardId }, { $set: { 'video.status': 'error', 'video.error': message }, $unset: { 'video.progress': '' } });
    logger.error('Quote video failed', { cardId: job.data.cardId, attempt: attempt.number, final: attempt.final, error: message });
    throw error;
  }
}));

quoteVideoQueue.on('failed', (job, err) => logger.error('Quote video job failed', { jobId: job?.id, error: err.message }));

export async function addQuoteVideoJob(cardId: string, userId: string, lengthSec: number): Promise<void> {
  await quoteVideoQueue.add({ cardId, userId }, { attempts: 2, backoff: { type: 'exponential', delay: 10000 }, timeout: 300_000 + renderTimeoutMs(lengthSec) });
}
