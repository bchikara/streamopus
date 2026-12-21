import { randomUUID } from 'crypto';
import { Recording } from '../../models/Project';
import { findClipSourceTrack } from '../clipSource';
import { getPresignedDownloadUrl, putBuffer } from '../r2Service';
import { streamService } from '../streamService';
import { POSTER_RESET } from '../posterUrl';
import { CUSTOM_PREFIX } from './coverKey';
import { framePreview, pickPosterTime, readSample, readStill } from './frames';
import { isDarkFrame } from '../../utils/thumbScore';
import { logger } from '../../utils/logger';

/**
 * A take's automatic poster frame (its Library and Today thumbnail and the
 * take page player's poster) picked from a frame that is not black. Older
 * takes began with seconds of black (rec-black-start), and the poster was
 * taken from the first second, so many show a black box.
 *
 * - New takes: `pickPosterTime` is used where the poster is made
 *   (audioExtractionService.generatePosterFrame).
 * - Existing takes, no migration: the first time a listing hands out a
 *   take's poster (posterUrl.ts posterOf), `checkPoster` queues it once.
 *   `Recording.posterPick` is claimed first, so each take is looked at once
 *   ever, by one process. The stored picture is read (one small frame); only
 *   when it is black is a new frame picked from the take and stored, and the
 *   public poster name renewed. A cover made in the thumbnail designer is
 *   never touched. Best effort: a failure leaves the old picture.
 */

/** What ffmpeg should open for a stored file (a signed link, or the local copy of an old upload). */
async function inputOf(key: string): Promise<string | null> {
  if ((await streamService.getR2FileInfo(key)).exists) return getPresignedDownloadUrl(key, 3600);
  return streamService.resolveLocalPath(key);
}

/** Black stored poster: a new one from the take; returns whether it changed. */
export async function repairPoster(recordingId: string): Promise<boolean> {
  const claimed = await Recording.findOneAndUpdate(
    { _id: recordingId, posterPick: { $ne: 1 }, thumbnail: { $type: 'string', $not: new RegExp(`^${CUSTOM_PREFIX}`) } },
    { $set: { posterPick: 1 } },
    { projection: { thumbnail: 1 } },
  ).lean<{ thumbnail?: string }>();
  const current = claimed?.thumbnail;
  if (!current) return false;
  const stored = await inputOf(current);
  const now = stored ? await readStill(stored).catch(() => null) : null;
  if (!now || !isDarkFrame(now.stats)) return false;

  const track = await findClipSourceTrack(recordingId);
  const video = track?.s3Key ? await inputOf(track.s3Key) : null;
  if (!video) return false;
  const length = (track as { duration?: number } | null)?.duration ?? 0;
  const t = await pickPosterTime(video, length);
  const sample = await readSample(video, t).catch(() => null);
  if (!sample || isDarkFrame(sample.stats)) return false;
  const jpg = await framePreview(video, t, 640);
  const key = `uploads/image/image_${randomUUID()}.jpg`;
  await putBuffer(key, jpg, 'image/jpeg');
  // Only over the picture that was checked: a cover chosen meanwhile wins.
  const done = await Recording.updateOne({ _id: recordingId, thumbnail: current }, { $set: { thumbnail: key }, $unset: POSTER_RESET });
  logger.info('Black poster replaced', { recordingId, at: t, changed: done.modifiedCount > 0 });
  return done.modifiedCount > 0;
}

const seen = new Set<string>();
const waiting: string[] = [];
let running = false;
const MAX_WAITING = 200;

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (let id = waiting.shift(); id; id = waiting.shift()) {
      await repairPoster(id).catch((err: unknown) => logger.warn('Poster check skipped', { recordingId: id, error: (err as Error).message }));
    }
  } finally { running = false; }
}

/** Queue a take's one-time poster check (one at a time per process; never blocks the caller). */
export function checkPoster(recordingId: string): void {
  if (seen.has(recordingId) || waiting.length >= MAX_WAITING) return;
  seen.add(recordingId);
  waiting.push(recordingId);
  void drain();
}
