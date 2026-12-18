import mongoose from 'mongoose';
import { MultipartUpload } from '../models/MultipartUpload';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import { takeUploadStates, type TakeRow } from './takeUploadState';

/**
 * "Keep what arrived" on a take whose upload did not finish (Riverside's "continue with what was uploaded"):
 * the tracks that are saved stay, the ones that never got a file go, open uploads of the take are closed,
 * and the take is ready with the length of what it holds. Only for a take that did not finish and holds
 * something playable; anything still moving is refused, so it can never cut an upload short.
 */

export type KeepResult = { ok: true } | { ok: false; status: number; message: string };

export async function keepWhatArrived(recordingId: string): Promise<KeepResult> {
  const rec = await Recording.findById(recordingId).select('sessionId tempRecordingId takeParts status duration createdAt').lean<TakeRow>();
  if (!rec) return { ok: false, status: 404, message: 'Take not found' };
  const upload = (await takeUploadStates([rec])).get(String(rec._id));
  if (!upload || upload.state === 'uploading') return { ok: false, status: 409, message: 'This take is still saving.' };
  if (!upload.arrived) return { ok: false, status: 409, message: 'Nothing playable arrived for this take. Remove it instead.' };
  const id = new mongoose.Types.ObjectId(recordingId);
  const ready = await Track.find({ recordingId: id, status: 'ready' }).select('duration').lean<Array<{ _id: mongoose.Types.ObjectId; duration?: number }>>();
  const unfinished = await Track.find({ recordingId: id, status: { $ne: 'ready' } }).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  if (unfinished.length) {
    await Track.deleteMany({ _id: { $in: unfinished.map((t) => t._id) } });
    await Recording.updateOne({ _id: id }, { $pull: { trackIds: { $in: unfinished.map((t) => t._id) } } });
  }
  if (rec.tempRecordingId) {
    await MultipartUpload.updateMany({ recordingClientId: rec.tempRecordingId, status: { $nin: ['completed', 'aborted'] } }, { $set: { status: 'aborted' } });
  }
  const longest = Math.max(rec.duration ?? 0, ...ready.map((t) => t.duration ?? 0));
  await Recording.updateOne({ _id: id, status: 'processing' }, { $set: { status: 'ready', duration: longest } });
  return { ok: true };
}
