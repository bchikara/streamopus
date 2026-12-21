import { track } from './analytics/track';
import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { Recording, Project, IRecording } from '../models/Project';
import { Track } from '../models/Track';
import { audioExtractionQueue } from '../queues/audioExtractionQueue';
import { waveformQueue } from '../queues/waveformQueue';
import { logger } from '../utils/logger';
import { recordActivity } from './activity';
import { env } from '../config/env';
import type { MediaProbe } from './media/probe';
import { enqueuePrepare } from '../queues/mediaPrepareQueue';
import { importTagsOf, type ImportOrigin } from './media/importTags';

const R2_BUCKET = env.R2_BUCKET_NAME;

/**
 * What a track is made from, independent of how it arrived. A file upload and
 * a stitched studio take both reduce to this, so they share one track builder.
 */
export interface TrackSource {
  participantId: mongoose.Types.ObjectId | string;
  name: string;
  size: number;
  mimeType: string;
  /** Stable per recording, so a retried assembly can tell the track already exists. */
  sourceId: string;
  sourceType: 'camera' | 'screen' | 'mic' | 'system-audio' | 'program' | 'music';
  durationSec?: number;
  /**
   * Known to have no soundtrack (a screen share without system audio). Skips
   * the extracted-audio track, which would otherwise sit in 'processing' and
   * then fail. Undefined = unknown, extract as before.
   */
  hasAudio?: boolean;
  /** The picture's size as shown, when known (studio takes; uploads get theirs from the probe). */
  width?: number;
  height?: number;
}

/**
 * A video track plus a pending audio track the extraction queue fills. A screen
 * share's soundtrack is system audio, a camera's is the mic.
 */
export async function createVideoTracks(source: TrackSource, recording: IRecording, r2Key: string): Promise<mongoose.Types.ObjectId[]> {
  const recordingName = source.name;
  const audioFileName = `${recordingName.replace(/\.[^/.]+$/, '')}.mp3`;
  const duration = source.durationSec ?? 0;

  const videoTrack = new Track({
    recordingId: recording._id,
    participantId: source.participantId,
    sourceId: source.sourceId,
    sourceType: source.sourceType,
    sourceName: source.name,
    type: 'video',
    s3Key: r2Key, s3Bucket: R2_BUCKET, url: r2Key,
    size: source.size, codec: source.mimeType.includes('webm') ? 'vp8' : 'h264', bitrate: 0, duration,
    ...(source.width && source.height ? { width: source.width, height: source.height } : {}),
    status: 'ready', format: source.mimeType || 'video/mp4',
    chunkIds: [], chunkCount: 0, qualityProfile: 'source', isOriginalQuality: true, hidden: false,
  });
  await videoTrack.save();
  if (source.hasAudio === false) return [videoTrack._id as mongoose.Types.ObjectId];

  const audioTrack = new Track({
    recordingId: recording._id,
    participantId: source.participantId,
    sourceId: `${source.sourceId}-audio`,
    sourceType: source.sourceType === 'screen' ? 'system-audio' : 'mic',
    sourceName: audioFileName,
    type: 'audio',
    s3Key: `pending-extraction/${randomUUID()}`, s3Bucket: R2_BUCKET, url: 'pending-extraction',
    size: 0, codec: 'mp3', bitrate: 128000, duration: 0,
    status: 'processing', format: 'audio/mpeg',
    chunkIds: [], chunkCount: 0, qualityProfile: 'high', isOriginalQuality: false, hidden: false,
  });
  await audioTrack.save();

  await audioExtractionQueue.add({
    recordingId: String(recording._id),
    trackId: String(audioTrack._id),
    videoFilePath: r2Key,
    recordingName,
  });

  return [videoTrack._id as mongoose.Types.ObjectId, audioTrack._id as mongoose.Types.ObjectId];
}

function audioCodecOf(mimeType: string): string {
  if (mimeType.includes('wav')) return 'pcm';
  if (mimeType.includes('webm') || mimeType.includes('ogg')) return 'opus';
  return mimeType.includes('mp4') || mimeType.includes('m4a') || mimeType.includes('aac') ? 'aac' : 'mp3';
}

export async function createAudioTracks(source: TrackSource, recording: IRecording, r2Key: string): Promise<mongoose.Types.ObjectId[]> {
  const audioTrack = new Track({
    recordingId: recording._id,
    participantId: source.participantId,
    sourceId: source.sourceId,
    sourceType: source.sourceType,
    sourceName: source.name,
    type: 'audio',
    s3Key: r2Key, s3Bucket: R2_BUCKET, url: r2Key,
    size: source.size, codec: audioCodecOf(source.mimeType), bitrate: source.mimeType.includes('wav') ? 768000 : 128000,
    duration: source.durationSec ?? 0,
    status: 'ready', format: source.mimeType || 'audio/mpeg',
    chunkIds: [], chunkCount: 0, qualityProfile: 'source', isOriginalQuality: true, hidden: false,
  });
  await audioTrack.save();

  await waveformQueue.add({
    recordingId: String(recording._id),
    trackId: String(audioTrack._id),
    audioFilePath: r2Key,
  });

  return [audioTrack._id as mongoose.Types.ObjectId];
}

/** A whole file someone added to their Library, already in storage, by either upload route. */
export interface AddedFile {
  userId: string;
  projectId: string;
  /** Set when the file was added from a session's page, so it shows there. */
  sessionId?: string;
  name: string;
  size: number;
  r2Key: string;
  /** What the file was read to be at upload (services/media/probe.ts). */
  probe: MediaProbe;
  /** How it arrived, kept with its tags: picked on this computer (default), from a phone link, or imported from a link. */
  origin?: ImportOrigin;
}

/**
 * The one way an added file becomes a recording, for small uploads
 * (POST /api/upload) and resumable ones (/api/uploads/multipart) alike: the
 * same rows, the same jobs. The recording starts "preparing" and the prepare
 * job (queues/mediaPrepareQueue.ts) stores what the file holds, makes a
 * browser copy when needed, marks it editable and starts the transcript.
 */
export async function createRecordingFromFile(file: AddedFile): Promise<IRecording> {
  const recording = new Recording({
    projectId: file.projectId,
    ...(file.sessionId ? { sessionId: file.sessionId } : {}),
    name: file.name.slice(0, 200),
    duration: 0, trackIds: [], tracks: [],
    status: 'processing',
    prep: { state: 'preparing', editable: false, step: 'reading', startedAt: new Date(), transcript: 'waiting' },
    importTags: importTagsOf(file.probe, file.origin ?? 'upload'),
  });
  await recording.save();

  const { probe } = file;
  const source: TrackSource = {
    participantId: file.userId, name: file.name, size: file.size, mimeType: probe.mimeType,
    sourceId: `upload-${probe.kind}-1`, sourceType: probe.kind === 'audio' ? 'mic' : 'camera',
    // Left unknown on purpose: the extraction job also makes the poster frame, and handles a silent video itself.
    ...(probe.width && probe.height ? { width: probe.width, height: probe.height } : {}),
  };
  const trackIds = probe.kind === 'video'
    ? await createVideoTracks(source, recording, file.r2Key)
    : await createAudioTracks(source, recording, file.r2Key);

  recording.trackIds = trackIds;
  recording.status = 'ready';
  await recording.save();

  const project = await Project.findById(file.projectId);
  if (project) {
    project.recordings.push(recording._id as mongoose.Types.ObjectId);
    await project.save();
  } else {
    logger.warn('Project not found for upload', { projectId: file.projectId });
  }

  void recordActivity({ actorId: file.userId, action: 'take.created', target: { kind: 'take', id: recording._id, name: recording.name }, where: { projectId: file.projectId }, detail: 'added a file' });
  await enqueuePrepare({ recordingId: String(recording._id), userId: file.userId });
  if (file.origin !== 'avatar') track(file.userId, 'media_added', { video: probe.kind === 'video' }, { dedupeKey: String(recording._id) });
  logger.info('Recording created from an added file', { recordingId: String(recording._id), kind: probe.kind, container: probe.container });
  return recording;
}
