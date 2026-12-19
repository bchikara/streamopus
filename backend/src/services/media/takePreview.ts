import fs from 'fs/promises';
import { Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import { logger } from '../../utils/logger';
import { deleteObject, deleteTempFile, downloadFromR2, getPresignedDownloadUrl, putFileStreamed } from '../r2Service';
import { indexFirst, measuredDuration, probeMedia } from './probe';
import { previewPlan } from './preview';
import { makeProxy, proxyPath } from './proxy';

/**
 * The editor's light copy of an assembled studio take (job: queues/mediaPrepareQueue.ts,
 * `trackId`). A 4K or 60 fps take plays in the editor from a 720p H.264 copy
 * (media/proxy.ts keeps the rate up to 60), the way added files already do;
 * the original stays untouched for export and download. Never holds the take
 * up: the take is saved and editable before this runs, and a failed copy
 * leaves the original playing.
 */

const URL_SECONDS = 6 * 3600;

export async function prepareTakePreview(trackId: string): Promise<void> {
  const track = await Track.findById(trackId).select('s3Key recordingId type proxy');
  if (!track?.s3Key || track.type !== 'video' || track.proxy?.status === 'ready') return;
  const url = await getPresignedDownloadUrl(track.s3Key, URL_SECONDS);
  const result = await probeMedia(url, 60_000);
  if (!result.ok) { logger.warn('Take preview: file not readable', { trackId, reason: result.reason }); return; }
  const probe = { ...result.probe };
  if (!probe.duration) probe.duration = await measuredDuration(url, probe.kind);
  const mp4 = probe.container.includes('mp4') || probe.container.includes('mov');
  const plan = previewPlan({ probe, indexFirst: mp4 ? await indexFirst(url) : undefined });
  await Track.updateOne({ _id: track._id }, { $set: {
    ...(probe.fps ? { fps: probe.fps } : {}),
    ...(probe.width && probe.height ? { width: probe.width, height: probe.height, resolution: `${probe.width}x${probe.height}` } : {}),
    proxy: { status: plan.proxy ? 'making' : 'none', reason: plan.reason },
  } });
  if (!plan.proxy) return;

  const local = await downloadFromR2(track.s3Key);
  const out = proxyPath(probe);
  try {
    await makeProxy(local, out, probe, () => undefined, plan.remux);
    const key = `uploads/proxies/${track._id}.mp4`;
    const sizeBytes = await putFileStreamed(key, out, 'video/mp4');
    // Deleted while the copy was being made: nothing would ever remove it.
    if (!(await Recording.exists({ _id: track.recordingId }))) { await deleteObject(key); return; }
    await Track.updateOne({ _id: track._id }, { $set: { proxy: { status: 'ready', reason: plan.reason, key, sizeBytes } } });
    logger.info('Take preview made', { trackId, reason: plan.reason, sizeBytes });
  } catch (error) {
    await Track.updateOne({ _id: track._id }, { $set: { proxy: { status: 'error', reason: plan.reason, error: (error as Error).message.slice(0, 500) } } });
    logger.warn('Take preview failed; the original plays', { trackId, error: (error as Error).message });
  } finally {
    await deleteTempFile(local);
    await fs.unlink(out).catch(() => undefined);
  }
}
