import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { Recording, Project, IRecording } from '../models/Project';
import { IMultipartUpload } from '../models/MultipartUpload';
import { Track } from '../models/Track';
import { audioExtractionQueue } from '../queues/audioExtractionQueue';
import { waveformQueue } from '../queues/waveformQueue';
import { logger } from '../utils/logger';

const R2_BUCKET = process.env.R2_BUCKET_NAME || 'opus';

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
  sourceType: 'camera' | 'screen' | 'mic' | 'system-audio' | 'program';
  durationSec?: number;
  /**
   * Known to have no soundtrack (a screen share without system audio). Skips
   * the extracted-audio track, which would otherwise sit in 'processing' and
   * then fail. Undefined = unknown, extract as before.
   */
  hasAudio?: boolean;
}

function fromUpload(upload: IMultipartUpload, kind: 'video' | 'audio' | 'image'): TrackSource {
  return {
    participantId: upload.userId,
    name: upload.fileName,
    size: upload.fileSize || 0,
    mimeType: upload.mimeType,
    sourceId: `upload-${kind}-1`,
    sourceType: kind === 'audio' ? 'mic' : 'camera',
  };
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

async function createImageTrack(upload: IMultipartUpload, recording: IRecording, r2Key: string): Promise<mongoose.Types.ObjectId[]> {
  const imageTrack = new Track({
    recordingId: recording._id,
    participantId: upload.userId,
    sourceId: 'upload-image-1',
    sourceType: 'camera',
    sourceName: upload.fileName,
    type: 'video',
    s3Key: r2Key, s3Bucket: R2_BUCKET, url: r2Key,
    size: upload.fileSize || 0, codec: 'jpeg', bitrate: 0, duration: 5,
    status: 'ready', format: upload.mimeType || 'image/jpeg',
    chunkIds: [], chunkCount: 0, qualityProfile: 'source', isOriginalQuality: true, hidden: false,
  });
  await imageTrack.save();
  return [imageTrack._id as mongoose.Types.ObjectId];
}

export async function createRecordingFromUpload(upload: IMultipartUpload, r2Key: string): Promise<IRecording> {
  const recording = new Recording({
    projectId: upload.projectId,
    sessionId: upload.sessionId,
    name: upload.fileName,
    duration: 0,
    trackIds: [],
    tracks: [],
    status: 'processing',
  });
  await recording.save();

  let trackIds: mongoose.Types.ObjectId[] = [];
  if (upload.fileType === 'video') {
    trackIds = await createVideoTracks(fromUpload(upload, 'video'), recording, r2Key);
  } else if (upload.fileType === 'audio') {
    trackIds = await createAudioTracks(fromUpload(upload, 'audio'), recording, r2Key);
  } else if (upload.fileType === 'image') {
    trackIds = await createImageTrack(upload, recording, r2Key);
  }

  recording.trackIds = trackIds;
  recording.status = 'ready';
  await recording.save();

  const project = await Project.findById(upload.projectId);
  if (project) {
    project.recordings.push(recording._id as mongoose.Types.ObjectId);
    await project.save();
  } else {
    logger.warn('Project not found for upload', { projectId: upload.projectId });
  }

  return recording;
}
