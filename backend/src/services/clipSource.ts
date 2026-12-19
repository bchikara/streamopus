import { Track } from '../models/Track';

/**
 * Picks the track a clip is cut from. The review sheet previews this same
 * track, so what a person watches while adjusting is what gets rendered.
 *
 * A studio take with two or more people on camera and a program file (the
 * studio's own composite of everyone) is cut from the program: it is the one
 * picture with everybody in it, so a vertical crop can follow whoever talks
 * (services/clipFollowPlan.ts). Otherwise camera first: a vertical crop of a
 * screen share is usually unreadable, while a camera framing survives it.
 * Falls back to any ready video track so a screen-only recording still yields
 * something rather than failing.
 */
export async function findClipSourceTrack(recordingId: string) {
  const program = await Track.findOne({ recordingId, type: 'video', sourceType: 'program', status: 'ready' }).sort({ createdAt: 1 });
  if (program) {
    const people = await Track.distinct('participantId', { recordingId, type: 'video', sourceType: 'camera', status: 'ready' });
    if (people.length > 1) return program;
  }

  const camera = await Track.findOne({
    recordingId, type: 'video', sourceType: 'camera', status: 'ready',
  }).sort({ createdAt: 1 });
  if (camera) return camera;

  return Track.findOne({ recordingId, type: 'video', status: 'ready' }).sort({ createdAt: 1 });
}
