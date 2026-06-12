import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { Recording, Project, IRecording } from '../models/Project';
import { IMultipartUpload } from '../models/MultipartUpload';
import { Track } from '../models/Track';
import { audioExtractionQueue } from '../queues/audioExtractionQueue';
import { waveformQueue } from '../queues/waveformQueue';
import { logger } from '../utils/logger';

const R2_BUCKET = process.env.R2_BUCKET_NAME || 'opus';

async function createVideoTracks(upload: IMultipartUpload, recording: IRecording, r2Key: string): Promise<mongoose.Types.ObjectId[]> {
  const recordingName = upload.fileName;
  const audioFileName = `${recordingName.replace(/\.[^/.]+$/, '')}.mp3`;

  const videoTrack = new Track({
    recordingId: recording._id,
    participantId: upload.userId,
    sourceId: 'upload-video-1',
    sourceType: 'camera',
    sourceName: upload.fileName,
    type: 'video',
    s3Key: r2Key, s3Bucket: R2_BUCKET, url: r2Key,
    size: upload.fileSize || 0, codec: 'h264', bitrate: 0, duration: 0,
    status: 'ready', format: upload.mimeType || 'video/mp4',
    chunkIds: [], chunkCount: 0, qualityProfile: 'source', isOriginalQuality: true, hidden: false,
  });
  await videoTrack.save();

  const audioTrack = new Track({
    recordingId: recording._id,
    participantId: upload.userId,
    sourceId: 'upload-audio-1',
    sourceType: 'mic',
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

async function createAudioTracks(upload: IMultipartUpload, recording: IRecording, r2Key: string): Promise<mongoose.Types.ObjectId[]> {
  const audioTrack = new Track({
    recordingId: recording._id,
    participantId: upload.userId,
    sourceId: 'upload-audio-1',
    sourceType: 'mic',
    sourceName: upload.fileName,
    type: 'audio',
    s3Key: r2Key, s3Bucket: R2_BUCKET, url: r2Key,
    size: upload.fileSize || 0, codec: 'mp3', bitrate: 128000, duration: 0,
    status: 'ready', format: upload.mimeType || 'audio/mpeg',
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
    trackIds = await createVideoTracks(upload, recording, r2Key);
  } else if (upload.fileType === 'audio') {
    trackIds = await createAudioTracks(upload, recording, r2Key);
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
