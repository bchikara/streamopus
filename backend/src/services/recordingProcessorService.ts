import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import fs from 'fs';
import mongoose from 'mongoose';
import { Chunk, IChunk } from '../models/Chunk';
import { Track } from '../models/Track';
import { ProcessingJob, IProcessingJob } from '../models/ProcessingJob';
import { Recording } from '../models/Project';
import Participant from '../models/Participant';
import { WaveformChunk } from '../models/WaveformChunk';
import { ChunkDownloadService } from './chunkDownloadService';
import { FfmpegService } from './ffmpegService';
import { logger } from '../utils/logger';

const s3Client = new S3Client({
  region: 'us-east-1',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  forcePathStyle: true,
  maxAttempts: 3,
});

const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'opus-recordings';

function getTrackUrl(trackId: string): string {
  return `/api/stream/track/${trackId}`;
}

async function resolveParticipantName(participantId: string): Promise<string> {
  try {
    const participant = await Participant.findOne({ userId: participantId });
    if (participant?.name) return participant.name.replace(/[^a-zA-Z0-9]/g, '');
  } catch (error) {
    logger.error(`Error fetching participant ${participantId}`, error as Error);
  }
  return 'Unknown';
}

async function uploadToR2(filePath: string, key: string): Promise<string> {
  const fileStream = fs.createReadStream(filePath);
  const fileBuffer = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    fileStream.on('data', (chunk: string | Buffer) => chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk));
    fileStream.on('end', () => resolve(Buffer.concat(chunks)));
    fileStream.on('error', reject);
  });

  await s3Client.send(new PutObjectCommand({ Bucket: BUCKET_NAME, Key: key, Body: fileBuffer, ContentType: 'video/mp4' }));
  return key;
}

// Re-export for backward compatibility with anything that imports directly
export { ChunkDownloadService, FfmpegService };
export type { IChunk };

export class RecordingProcessorService {
  static validateChunk = ChunkDownloadService.validateChunk;
  static downloadChunk = ChunkDownloadService.downloadChunk.bind(ChunkDownloadService);
  static downloadAllChunks = ChunkDownloadService.downloadAllChunks.bind(ChunkDownloadService);
  static cleanupChunks = ChunkDownloadService.cleanupChunks.bind(ChunkDownloadService);
  static concatenateChunks = FfmpegService.concatenateChunks.bind(FfmpegService);
  static extractAudio = FfmpegService.extractAudio.bind(FfmpegService);
  static getVideoDuration = FfmpegService.getVideoDuration.bind(FfmpegService);
  static extractMediaMetadata = FfmpegService.extractMediaMetadata.bind(FfmpegService);
  static generateThumbnail = FfmpegService.generateThumbnail.bind(FfmpegService);
  static uploadToR2 = uploadToR2;

  static async processRecording(
    recordingId: string,
    projectId: string,
    onProgress?: (stage: string, progress: number) => void
  ): Promise<{ trackIds: mongoose.Types.ObjectId[]; duration: number; processingJobId: mongoose.Types.ObjectId }> {
    let processingJob: IProcessingJob | null = null;

    try {
      const recordingDoc = await Recording.findById(recordingId);
      if (!recordingDoc) throw new Error(`Recording not found: ${recordingId}`);

      const chunks = await Chunk.find({
        recordingId: new mongoose.Types.ObjectId(recordingId),
        uploadStatus: 'completed',
        deletedAt: null,
      }).sort({ chunkIndex: 1, uploadedAt: 1 });

      if (chunks.length === 0) throw new Error('No chunks found for recording');

      // Group by participantId + sourceId
      const grouped = new Map<string, IChunk[]>();
      for (const chunk of chunks) {
        const key = `${chunk.participantId}-${chunk.sourceId}`;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key)!.push(chunk);
      }

      processingJob = new ProcessingJob({
        recordingId: new mongoose.Types.ObjectId(recordingId),
        projectId: new mongoose.Types.ObjectId(projectId),
        type: 'recording-processing',
        status: 'processing',
        stages: [
          { name: 'download_chunks', status: 'pending', progress: 0 },
          { name: 'validate_chunks', status: 'pending', progress: 0 },
          { name: 'concatenate', status: 'pending', progress: 0 },
          { name: 'extract_audio', status: 'pending', progress: 0 },
          { name: 'create_tracks', status: 'pending', progress: 0 },
          { name: 'update_recording', status: 'pending', progress: 0 },
        ],
        input: { totalChunks: chunks.length, participantCount: grouped.size },
        attemptCount: 0,
        maxAttempts: 3,
        canRetry: true,
        priority: 0,
      });
      await processingJob.save();

      const createdTracks: mongoose.Types.ObjectId[] = [];
      let maxDuration = 0;
      const allChunkPaths: string[] = [];

      for (const [key, chunkGroup] of grouped.entries()) {
        const participantId = key.substring(0, 24);
        const sourceId = key.substring(25);
        const participantName = await resolveParticipantName(participantId);

        await processingJob.startStage('download_chunks');
        const { chunkPaths, chunkDocs } = await ChunkDownloadService.downloadAllChunks(
          chunkGroup,
          (downloaded, total) => { if (onProgress) onProgress('downloading', Math.floor((downloaded / total) * 100)); }
        );

        if (chunkPaths.length === 0) {
          logger.warn(`No valid chunks for ${key}, skipping`);
          continue;
        }

        await processingJob.completeStage('download_chunks', { chunksDownloaded: chunkPaths.length, totalChunks: chunkGroup.length });

        await processingJob.startStage('validate_chunks');
        await processingJob.completeStage('validate_chunks', { validChunks: chunkPaths.length, invalidChunks: chunkGroup.length - chunkPaths.length });

        await processingJob.startStage('concatenate');
        const outputFileName = `track-${recordingId}-${participantId}-${sourceId}-${Date.now()}`;
        const videoPath = await FfmpegService.concatenateChunks(chunkPaths, outputFileName, (p) => { if (onProgress) onProgress('concatenating', p); });
        const videoMetadata = await FfmpegService.extractMediaMetadata(videoPath);
        maxDuration = Math.max(maxDuration, videoMetadata.duration);
        await processingJob.completeStage('concatenate', { outputPath: videoPath, outputSize: videoMetadata.size, duration: videoMetadata.duration });

        const hasVideo = chunkGroup.some(c => c.streamType === 'video' || c.streamType === 'audio-video');
        const sourceType = chunkGroup[0].sourceType;
        const fileExtension = hasVideo ? 'mp4' : 'mp3';
        const trackName = `${participantName}_${sourceType}`;
        const videoR2Key = `processed/${recordingId}/${participantId}/${sourceId}/${trackName}.${fileExtension}`;
        await uploadToR2(videoPath, videoR2Key);

        await processingJob.startStage('create_tracks');
        const trackObjectId = new mongoose.Types.ObjectId();
        const track = new Track({
          _id: trackObjectId,
          recordingId: new mongoose.Types.ObjectId(recordingId),
          participantId: new mongoose.Types.ObjectId(participantId),
          sourceId,
          sourceType,
          sourceName: trackName,
          type: hasVideo ? 'video' : 'audio',
          s3Bucket: BUCKET_NAME,
          s3Key: videoR2Key,
          url: getTrackUrl(trackObjectId.toString()),
          size: videoMetadata.size,
          codec: videoMetadata.codec,
          bitrate: videoMetadata.bitrate,
          duration: videoMetadata.duration,
          format: videoMetadata.format,
          resolution: videoMetadata.resolution,
          width: videoMetadata.width,
          height: videoMetadata.height,
          fps: videoMetadata.fps,
          aspectRatio: videoMetadata.aspectRatio,
          sampleRate: videoMetadata.sampleRate,
          channels: videoMetadata.channels,
          audioCodec: videoMetadata.audioCodec,
          status: 'ready',
          processedAt: new Date(),
          chunkIds: chunkDocs.map(c => c._id),
          chunkCount: chunkDocs.length,
          qualityProfile: 'source',
          isOriginalQuality: true,
          hidden: false,
        });
        await track.save();
        createdTracks.push(track._id as mongoose.Types.ObjectId);

        for (const chunk of chunkDocs) {
          await chunk.markAsProcessed(track._id as mongoose.Types.ObjectId);
        }

        await processingJob.completeStage('create_tracks', { trackId: track._id, trackName: `${trackName}.${fileExtension}`, tracksCreated: 1 });
        allChunkPaths.push(...chunkPaths);
      }

      await processingJob.startStage('update_recording');
      const recording = await Recording.findById(recordingId);
      if (recording) {
        recording.trackIds = createdTracks;
        recording.status = 'ready';
        recording.duration = maxDuration;
        recording.processingJobId = processingJob._id as mongoose.Types.ObjectId;
        await recording.save();
      }
      await processingJob.completeStage('update_recording', { trackCount: createdTracks.length });
      await processingJob.complete({ trackIds: createdTracks, duration: maxDuration });

      await this.finalizeWaveforms(recordingId);
      await ChunkDownloadService.cleanupChunks(allChunkPaths);

      logger.info('Recording processing complete', { recordingId, tracks: createdTracks.length, duration: maxDuration });

      return { trackIds: createdTracks, duration: maxDuration, processingJobId: processingJob._id as mongoose.Types.ObjectId };
    } catch (error) {
      logger.error('Recording processing failed', error as Error);
      if (processingJob) await processingJob.fail(error instanceof Error ? error.message : 'Unknown error');
      const recording = await Recording.findById(recordingId);
      if (recording) { recording.status = 'error'; await recording.save(); }
      throw error;
    }
  }

  static async finalizeWaveforms(recordingId: string): Promise<void> {
    try {
      const recording = await Recording.findById(recordingId);
      if (!recording?.tempRecordingId) {
        logger.warn(`Recording missing tempRecordingId: ${recordingId}`);
        return;
      }

      const { tempRecordingId } = recording;
      await WaveformChunk.updateMany({ tempRecordingId }, { $set: { recordingId: new mongoose.Types.ObjectId(recordingId) } });

      const tracks = await Track.find({ recordingId, status: 'ready' });
      if (tracks.length === 0) return;

      for (const track of tracks) {
        const chunks = await WaveformChunk.find({ recordingId, sourceId: track.sourceId }).sort({ chunkIndex: 1 });
        if (chunks.length === 0) continue;

        const fullWaveform = chunks.flatMap(chunk => chunk.samples);
        const TARGET_SAMPLES = 500;

        let finalWaveform: number[];
        if (fullWaveform.length > TARGET_SAMPLES) {
          finalWaveform = [];
          const samplesPerBucket = fullWaveform.length / TARGET_SAMPLES;
          for (let i = 0; i < TARGET_SAMPLES; i++) {
            const start = Math.floor(i * samplesPerBucket);
            const end = Math.floor((i + 1) * samplesPerBucket);
            finalWaveform.push(Math.max(...fullWaveform.slice(start, end)));
          }
        } else {
          finalWaveform = fullWaveform;
        }

        track.waveformData = finalWaveform;
        await track.save();
        await WaveformChunk.updateMany({ recordingId, sourceId: track.sourceId }, { $set: { trackId: track._id } });
      }

      await WaveformChunk.deleteMany({ recordingId });
      logger.debug('Waveforms finalized', { recordingId });
    } catch (error) {
      logger.error('WaveformFinalize error', error as Error);
    }
  }
}
