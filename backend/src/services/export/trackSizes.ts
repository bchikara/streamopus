import { Track } from '../../models/Track';
import type { EditDoc } from '../../utils/editSchema';
import { logger } from '../../utils/logger';
import { probeMedia } from '../media/probe';
import { getPresignedDownloadUrl } from '../r2Service';
import { placedPictures, unsizedTracks } from './fourK';
import type { PlanSource } from './planTimeline';

/**
 * Picture sizes for the 4K rule (fourK.ts). Takes recorded in Cue store no width and height on their
 * Track; the first time an export needs them they are read from the file itself (ffprobe on a signed
 * link reads only the header) and kept on the Track, so it happens once per file. The sources passed
 * in are filled in place. A file that cannot be read stays unknown, which holds 4K back.
 */

const PROBE_TIMEOUT_MS = 20_000;
const LINK_SEC = 600;
/** At most this many files are read per request; a later request reads the rest. */
const MAX_PROBES = 16;

async function readSize(trackId: string, key: string): Promise<{ width: number; height: number } | null> {
  const probed = await probeMedia(await getPresignedDownloadUrl(key, LINK_SEC), PROBE_TIMEOUT_MS);
  if (!probed.ok || !probed.probe.width || !probed.probe.height) {
    logger.warn('Picture size could not be read', { trackId, reason: probed.ok ? 'no picture' : probed.reason });
    return null;
  }
  return { width: probed.probe.width, height: probed.probe.height };
}

/** Reads and stores the sizes the edit's placed pictures lack. Returns how many were filled in. */
export async function fillPictureSizes(sources: ReadonlyArray<PlanSource>, doc: EditDoc): Promise<number> {
  const missing = unsizedTracks(sources, doc).slice(0, MAX_PROBES);
  if (missing.length === 0) return 0;
  const tracks = await Track.find({ _id: { $in: missing } }).select('s3Key width height').lean<Array<{ _id: unknown; s3Key?: string; width?: number; height?: number }>>();
  const sizes = new Map<string, { width: number; height: number }>();
  await Promise.all(tracks.map(async (t) => {
    const id = String(t._id);
    if (t.width && t.height) { sizes.set(id, { width: t.width, height: t.height }); return; }
    if (!t.s3Key) return;
    try {
      const size = await readSize(id, t.s3Key);
      if (!size) return;
      await Track.updateOne({ _id: t._id, $or: [{ width: { $exists: false } }, { width: null }, { width: 0 }] }, { $set: { width: size.width, height: size.height } });
      sizes.set(id, size);
    } catch (error) {
      logger.warn('Picture size could not be stored', { trackId: id, error: (error as Error).message });
    }
  }));
  for (const p of placedPictures(sources, doc)) {
    const size = sizes.get(p.media.trackId);
    if (size && !(p.media.width && p.media.height)) Object.assign(p.media, size);
  }
  return sizes.size;
}
