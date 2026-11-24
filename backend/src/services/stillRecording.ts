import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import mongoose from 'mongoose';
import { Project, Recording, type IRecording } from '../models/Project';
import { Track } from '../models/Track';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { uploadDirect } from './r2Service';
import type { Still } from './media/still';

/**
 * A picture added to a show from the editor's media bin becomes a recording of that show (`Recording.still`)
 * with one image track, so everything the bin and the editor already do for an added file holds for it:
 * it belongs to the show (the same-show checks of services/editSources.ts), it sits on its own slot of the
 * edit's source axis (EditDoc.sources), it is counted in storage, served by /api/stream/track/:id, read
 * by the export like any track, and deleted with the show. There is nothing to prepare or transcribe, so
 * it is editable at once. The Library leaves it out: it is editor media, not a take.
 */

/** Seconds an image's slot covers on the source axis: its clips are freeze frames of the slot's first moment. */
export const STILL_SOURCE_SEC = 1;
const PREFIX = 'uploads/stills/';

async function put(bytes: Buffer, key: string, mimeType: string): Promise<void> {
  await uploadDirect({ fileName: key, fileType: 'image', mimeType, stream: Readable.from(bytes), fileSize: bytes.length, customKey: key });
}

export async function createStillRecording(input: { userId: string; projectId: mongoose.Types.ObjectId | string; name: string; still: Still }): Promise<IRecording> {
  const { still } = input;
  const id = randomUUID();
  const key = `${PREFIX}${id}.${still.ext}`;
  const thumbKey = `${PREFIX}${id}-thumb.jpg`;
  await put(still.bytes, key, still.mime);
  await put(still.thumb, thumbKey, 'image/jpeg');
  const recording = new Recording({
    projectId: input.projectId, name: input.name.slice(0, 200), duration: STILL_SOURCE_SEC, trackIds: [], tracks: [],
    status: 'ready', thumbnail: thumbKey, still: { width: still.width, height: still.height },
    prep: { state: 'ready', editable: true, step: 'done', startedAt: new Date(), editableAt: new Date(), doneAt: new Date(), transcript: 'skipped', transcriptNote: 'A picture has no sound.' },
  });
  await recording.save();
  const track = await new Track({
    recordingId: recording._id, participantId: input.userId, sourceId: 'still-1', sourceType: 'camera', sourceName: input.name,
    type: 'video', s3Key: key, s3Bucket: env.R2_BUCKET_NAME, url: key, size: still.bytes.length + still.thumb.length,
    codec: still.ext, bitrate: 0, duration: STILL_SOURCE_SEC, width: still.width, height: still.height, hasAudio: false,
    status: 'ready', format: still.mime, chunkIds: [], chunkCount: 0, qualityProfile: 'source', isOriginalQuality: true, hidden: false,
  }).save();
  recording.trackIds = [track._id as mongoose.Types.ObjectId];
  await recording.save();
  await Project.updateOne({ _id: input.projectId }, { $push: { recordings: recording._id } });
  logger.info('Picture added to a show', { recordingId: String(recording._id), width: still.width, height: still.height });
  return recording;
}
