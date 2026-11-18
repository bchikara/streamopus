import { Track } from '../models/Track';

/**
 * Picks the track a clip is cut from. The review sheet previews this same
 * track, so what a person watches while adjusting is what gets rendered.
 *
 * Camera first: a vertical crop of a screen share is usually unreadable, while
 * a camera framing survives it. Falls back to any ready video track so a
 * screen-only recording still yields something rather than failing.
 */
export async function findClipSourceTrack(recordingId: string) {
  const camera = await Track.findOne({
    recordingId, type: 'video', sourceType: 'camera', status: 'ready',
  }).sort({ createdAt: 1 });
  if (camera) return camera;

  return Track.findOne({ recordingId, type: 'video', status: 'ready' }).sort({ createdAt: 1 });
}
