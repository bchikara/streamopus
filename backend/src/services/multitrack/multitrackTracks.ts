import mongoose from 'mongoose';
import { Recording, type IRecording } from '../../models/Project';
import { Track } from '../../models/Track';
import { Transcript, type ITranscriptWord } from '../../models/Transcript';
import type { IMultitrackFile } from '../../models/Multitrack';
import { audioExtractionQueue } from '../../queues/audioExtractionQueue';
import { waveformQueue } from '../../queues/waveformQueue';
import { createAudioTracks, createVideoTracks, type TrackSource } from '../uploadRecordingService';
import { turnsText } from '../transcriptMerge';
import { env } from '../../config/env';

/**
 * The tracks of a multitrack import, made the way an added file's are
 * (services/uploadRecordingService.ts) but from the file written at its place
 * on the take, with the person the file was given to. Rebuilt in place after
 * a nudge: the same track ids (edits keep pointing at them), a new file, the
 * sound taken out again and the waveform made again.
 */

export interface Built { key: string; size: number; mimeType: string; picture: boolean; durationSec: number }

function sourceOf(f: IMultitrackFile, built: Built): TrackSource {
  return {
    participantId: f.personId, name: f.name, size: built.size, mimeType: built.mimeType,
    sourceId: `mt-${f.slot}`, sourceType: built.picture ? 'camera' : 'mic', durationSec: built.durationSec,
    ...(f.hasAudio === false ? { hasAudio: false } : {}),
    ...(built.picture && f.width && f.height ? { width: f.width, height: f.height } : {}),
  };
}

async function measured(trackId: mongoose.Types.ObjectId, f: IMultitrackFile, built: Built): Promise<void> {
  await Track.updateOne({ _id: trackId }, { $set: {
    duration: built.durationSec, hasAudio: f.hasAudio !== false, hasVideo: built.picture,
    ...(built.picture && f.fps ? { fps: f.fps } : {}), ...(f.sampleRate ? { sampleRate: f.sampleRate } : {}),
  } });
}

/** First build: new tracks, linked to the take and its person. */
export async function createTracks(recording: IRecording, f: IMultitrackFile, built: Built): Promise<mongoose.Types.ObjectId[]> {
  const source = sourceOf(f, built);
  const ids = built.picture ? await createVideoTracks(source, recording, built.key) : await createAudioTracks(source, recording, built.key);
  await measured(ids[0], f, built);
  await Recording.updateOne(
    { _id: recording._id, 'participants.participantId': f.personId },
    { $addToSet: { trackIds: { $each: ids }, 'participants.$.tracks': { $each: ids } } },
  );
  return ids;
}

/** Tracks already made for this slot (an earlier attempt of the job). */
export async function existingTracks(recordingId: string, slot: number): Promise<mongoose.Types.ObjectId[]> {
  const found = await Track.find({ recordingId, sourceId: { $in: [`mt-${slot}`, `mt-${slot}-audio`] } }).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  return found.map((t) => t._id);
}

/** Rebuild: the same tracks point at the new file; the sound and the waveform are made again from it. */
export async function updateTracks(recordingId: string, f: IMultitrackFile, built: Built): Promise<void> {
  const tracks = await Track.find({ _id: { $in: f.trackIds ?? [] } }).select('type sourceId');
  for (const t of tracks) {
    if (t.sourceId === `mt-${f.slot}`) {
      await Track.updateOne({ _id: t._id }, { $set: { s3Key: built.key, url: built.key, size: built.size, format: built.mimeType } });
      await measured(t._id as mongoose.Types.ObjectId, f, built);
      if (!built.picture) await waveformQueue.add({ recordingId, trackId: String(t._id), audioFilePath: built.key });
    } else if (t.sourceId === `mt-${f.slot}-audio`) {
      await Track.updateOne({ _id: t._id }, { $set: { status: 'processing', s3Key: `pending-extraction/${new mongoose.Types.ObjectId()}`, s3Bucket: env.R2_BUCKET_NAME, url: 'pending-extraction' } });
      await audioExtractionQueue.add({ recordingId, trackId: String(t._id), videoFilePath: built.key, recordingName: f.name });
    }
  }
}

/** The file whose words are this person's in the transcript: their mic, else their camera (services/transcriptStart.ts voices). */
export function voiceSlot(files: IMultitrackFile[], personId: string): number | undefined {
  const own = files.filter((f) => String(f.personId) === personId && f.role !== 'sync' && f.hasAudio !== false);
  return (own.find((f) => f.role === 'mic') ?? own[0])?.slot;
}

/**
 * After a nudge the words of whoever moved move with them, so the transcript
 * stays on their sound without being made again. `moved`: seconds by slot.
 */
export async function shiftWords(recordingId: string, files: IMultitrackFile[], moved: Map<number, number>): Promise<void> {
  const transcript = await Transcript.findOne({ recordingId }).select('words').lean<{ _id: mongoose.Types.ObjectId; words?: ITranscriptWord[] }>();
  if (!transcript?.words?.length) return;
  const byName = new Map<string, number>();
  for (const f of files) {
    const slot = voiceSlot(files, String(f.personId));
    const d = slot !== undefined ? moved.get(slot) : undefined;
    if (d && slot === f.slot) byName.set(f.personName, d);
  }
  if (!byName.size) return;
  const words = transcript.words.map((w) => {
    const d = w.speaker ? byName.get(w.speaker) : undefined;
    return d ? { ...w, start: Math.max(0, w.start + d), end: Math.max(0, w.end + d) } : w;
  }).sort((a, b) => a.start - b.start || a.end - b.end);
  await Transcript.updateOne({ _id: transcript._id }, { $set: { words, fullText: turnsText(words) } });
}
