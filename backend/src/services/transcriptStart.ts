import mongoose from 'mongoose';
import { Recording, type IRecording } from '../models/Project';
import { Track, type ITrack } from '../models/Track';
import User from '../models/User';
import { addTranscriptionJob } from '../queues/transcriptionQueue';
import { sourceDuration } from './editSource';
import { refuseAi } from './usage';
import { configured } from './aiProviders';
import { comingSoon } from '../utils/comingSoon';
import { voicesAreOwnTracks } from '../utils/trackSpeakers';

/**
 * Starts a take's transcript: the Library's button (POST /api/recordings/:id/transcript)
 * and the automatic one after an upload (services/autoTranscript.ts) both come here,
 * so the same AI-minute rule and the same choice of sound apply to both.
 */

export type StartResult = { ok: true } | { ok: false; status: number; message: string; limit?: 'ai'; code?: 'ai-unavailable' };

export const TRANSCRIPTION_OFF = comingSoon('Transcription');

type SoundTrack = Pick<ITrack, 'participantId' | 'type' | 'sourceType'> & { s3Key?: string; format?: string; sourceId?: string };

/** Each person's own voice: their mic track, else their camera's sound. Screens and desktop sound are left out. */
export async function voices(recordingId: unknown): Promise<Map<string, SoundTrack>> {
  const studio = await Track.find({ recordingId, status: 'ready', hasAudio: { $ne: false }, isTranslatedTrack: { $ne: true }, sourceType: { $nin: ['screen', 'system-audio', 'music'] } })
    .select('participantId type sourceType sourceId s3Key format').lean<SoundTrack[]>();
  // The program mix holds everyone: used only when nobody has a track of their own.
  const own = studio.filter((t) => t.sourceType !== 'program');
  const byPerson = new Map<string, SoundTrack>();
  for (const t of own.length ? own : studio) {
    if (!t.s3Key) continue;
    const who = String(t.participantId ?? 'unknown');
    const have = byPerson.get(who);
    // Between two mic sound files, the one recorded as sound over the MP3 taken out of a camera's video.
    const own = t.sourceType === 'mic' && t.type === 'audio' && !/mpeg|mp3/i.test(t.format ?? '') && have?.sourceType === 'mic' && have.type === 'audio' && /mpeg|mp3/i.test(have.format ?? '');
    const better = !have || own || (t.sourceType === 'mic' && have.sourceType !== 'mic') || (t.type === 'audio' && have.type !== 'audio' && have.sourceType !== 'mic');
    if (better) byPerson.set(who, t);
  }
  return byPerson;
}

/** Each person's audio in storage, named: the job fetches it when it runs (services/transcriptionAudio.ts). */
async function partsFor(byPerson: Map<string, SoundTrack>, recording: IRecording): Promise<Array<{ s3Key: string; speaker: string }>> {
  const people = await User.find({ _id: { $in: Array.from(byPerson.keys()).filter((id) => mongoose.Types.ObjectId.isValid(id)) } }).select('name').lean<Array<{ _id: mongoose.Types.ObjectId; name?: string }>>();
  // Files imported together name their people (services/multitrack/), who are not users.
  const given = (id: string) => (recording.participants ?? []).find((p) => String(p.participantId) === id)?.participantName;
  const nameOf = (id: string) => people.find((u) => String(u._id) === id)?.name || given(id) || 'Speaker';
  const parts: Array<{ s3Key: string; speaker: string }> = [];
  for (const [who, t] of byPerson) parts.push({ s3Key: t.s3Key as string, speaker: nameOf(who) });
  // Same first names would read as one person: number them.
  const seen = new Map<string, number>();
  for (const part of parts) { const n = (seen.get(part.speaker) ?? 0) + 1; seen.set(part.speaker, n); if (n > 1) part.speaker = `${part.speaker} ${n}`; }
  return parts;
}

/**
 * `ownerId`: the show's owner, who is charged the AI time (the take's real length).
 * `language`: the spoken language the owner named (Cue's code, already checked against the provider's list); absent = detect it.
 */
export async function startTranscription(recording: IRecording, ownerId: string, language?: string): Promise<StartResult> {
  // No provider (no key, or one refused in production): the calm "not set up" state, before any AI time is counted.
  if (!configured('transcribe')) return { ok: false, status: 503, message: TRANSCRIPTION_OFF, code: 'ai-unavailable' };
  const seconds = await sourceDuration({ _id: recording._id as mongoose.Types.ObjectId, projectId: recording.projectId, name: recording.name, duration: recording.duration });
  const refused = await refuseAi(ownerId, seconds);
  if (refused) return { ok: false, status: 402, message: refused, limit: 'ai' };

  const byPerson = await voices(recording._id);
  const legacy = byPerson.size === 0 ? (recording.tracks ?? []).find((t) => (t.type === 'audio' || t.type === 'video') && t.status === 'ready') as { s3Key?: string } | undefined : undefined;
  if (byPerson.size === 0 && !legacy?.s3Key) return { ok: false, status: 400, message: 'No audio track available for transcription' };

  // Claimed in one step, so two starts cannot both pass while one is running. A 'queued' one can be asked
  // again (as before), in case its job was lost.
  const claimed = await Recording.updateOne({ _id: recording._id, transcriptStatus: { $ne: 'processing' } }, { $set: { transcriptStatus: 'queued' } });
  if (claimed.matchedCount === 0) return { ok: false, status: 409, message: 'Transcription already in progress' };
  recording.transcriptStatus = 'queued';
  try {
    const id = String(recording._id);
    if (legacy?.s3Key) {
      await addTranscriptionJob(id, { s3Key: legacy.s3Key }, language, ownerId);
    } else {
      const parts = await partsFor(byPerson, recording);
      // Tracks first: each person's own track names its words exactly, one person included. Mixed audio (a program
      // mix, an uploaded file) goes whole, and the provider's speaker labels are used (tracker ai-diarization).
      const tracks = [...byPerson.entries()].map(([participantId, t]) => ({ participantId, sourceType: t.sourceType, sourceId: t.sourceId }));
      await addTranscriptionJob(id, { s3Key: parts[0].s3Key }, language, ownerId, voicesAreOwnTracks(tracks) ? parts : undefined);
    }
    return { ok: true };
  } catch (error) {
    await Recording.updateOne({ _id: recording._id }, { $set: { transcriptStatus: 'error' } });
    throw error;
  }
}
