import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Track } from '../models/Track';
import { ownedRecording } from '../services/editSource';
import { inputLink } from '../services/export/storage';
import { MAX_SYNC_FILES, syncAngleFiles } from '../services/multitrack/angleSync';
import { logger } from '../utils/logger';
import { editFor } from '../services/workspaceAccess';

/** People syncing right now: one sync at a time per person (each decodes several files). */
const running = new Set<string>();

const isId = (x: unknown): x is string => typeof x === 'string' && mongoose.Types.ObjectId.isValid(x);

interface TrackLean { _id: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; s3Key?: string }

/** The tracks when every one is in the same recording and that recording is the caller's; else null. */
async function ownedTracks(ids: string[], userId: string): Promise<TrackLean[] | null> {
  const tracks = await Track.find({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } }).select('recordingId s3Key').lean<TrackLean[]>();
  if (tracks.length !== ids.length) return null;
  const recordings = new Set(tracks.map((t) => String(t.recordingId)));
  if (recordings.size !== 1) return null;
  return (await ownedRecording([...recordings][0], userId)) ? tracks : null;
}

/**
 * POST /api/edits/:id/angle-sync {reference, files: [trackId]}
 * Sync by sound in the editor: where each camera file (`files`) of one take of the edit sits against
 * the `reference` file of the same take, from their sound (services/multitrack/angleSync.ts). Answers
 * {reference, results: [{id, found, offsetSec, confidence, driftPpm, reason?}]}; the editor stores the
 * offsets in the edit. Owner only (anything else is 404); 429 while the caller's last sync still runs.
 */
export const syncAngles = async (req: Request, res: Response): Promise<void> => {
  const userId = String(req.user?.userId);
  const body = (req.body ?? {}) as { reference?: unknown; files?: unknown };
  const files = Array.isArray(body.files) ? Array.from(new Set(body.files.filter(isId))) : [];
  if (!isId(req.params.id) || !isId(userId) || !isId(body.reference) || files.length === 0 || files.length > MAX_SYNC_FILES || files.includes(body.reference)) {
    res.status(400).json({ success: false, message: `Pick a reference and 1 to ${MAX_SYNC_FILES} other cameras.` });
    return;
  }
  const reference = body.reference;
  if (running.has(userId)) { res.status(429).json({ success: false, message: 'A sync is still running. Wait for it to finish.' }); return; }
  running.add(userId);
  try {
    const edit = await editFor<{ _id: unknown }>(req.params.id, userId, 'edit', '_id');
    const tracks = edit ? await ownedTracks([reference, ...files], userId) : null;
    if (!tracks) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const keyOf = new Map(tracks.map((t) => [String(t._id), t.s3Key]));
    if ([reference, ...files].some((id) => !keyOf.get(id))) { res.status(409).json({ success: false, message: 'A file is still being prepared. Try again in a moment.' }); return; }
    const link = async (id: string) => ({ id, input: await inputLink(keyOf.get(id) as string) });
    const answer = await syncAngleFiles(await link(reference), await Promise.all(files.map(link)));
    if (!answer.ok) { res.status(422).json({ success: false, message: answer.message }); return; }
    res.json({ success: true, reference, results: answer.results });
  } catch (error) {
    logger.error('syncAngles failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not sync these cameras. Try again.' });
  } finally {
    running.delete(userId);
  }
};
