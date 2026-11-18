import { Request, Response } from 'express';
import { processUploadedFile, deleteUploadedFile, getUploadedFileInfo } from '../services/uploadService';
import { Recording, Project } from '../models/Project';
import { Track } from '../models/Track';
import { Types } from 'mongoose';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { audioExtractionQueue } from '../queues/audioExtractionQueue';
import { waveformQueue } from '../queues/waveformQueue';
import { R2FileManager } from '../services/r2Service';
import { logger } from '../utils/logger';
import type { UploadResult } from '../types/services';
import { canUploadTo } from '../services/sessionAccess';
import { emitToRecordingOwner } from '../services/ownerEmit';
import { refuseStorage } from '../services/usage';

/** Track files are reachable only by the owner of the project they belong to. */
async function ownsRecordingProject(projectId: unknown, userId: string): Promise<boolean> {
  const project = await Project.findById(projectId).select('userId');
  return Boolean(project && String(project.userId) === String(userId));
}

type UploadedFile = NonNullable<UploadResult['file']>;

interface UploadedRecordingSummary {
  id: unknown;
  name: string;
  file: UploadedFile;
}

export class UploadController {
  async uploadFile(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { projectId } = req.body;

      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      if (!projectId) {
        res.status(400).json({ error: 'Project ID is required' });
        return;
      }
      // Direct uploads are the owner adding to their Library; guests' takes go through multipart.
      if (!(await canUploadTo(userId, projectId, undefined))) {
        res.status(403).json({ error: 'You cannot upload into this project' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No file uploaded' });
        return;
      }
      const refusedStorage = await refuseStorage(userId, req.file.size);
      if (refusedStorage) { res.status(402).json({ error: refusedStorage, message: refusedStorage, limit: 'storage' }); return; }

      const result = processUploadedFile(req.file);
      if (!result.success || !result.file) {
        res.status(400).json({ error: result.message });
        return;
      }

      const recordingName = req.body.name || result.file.originalName;
      const R2_BUCKET = process.env.R2_BUCKET_NAME || 'opus';

      // Unify storage on R2: push the just-uploaded local file to R2 so ALL
      // uploads (small REST + large chunked) live in one durable store. The
      // track url/s3Key point at the R2 key; downstream workers (extraction,
      // waveform) and streaming all read from R2.
      const localPath = path.join(process.cwd(), 'uploads', result.file.path);
      const r2Type = result.file.type === 'audio' ? 'audio' : 'video';
      const { key: r2Key } = await R2FileManager.uploadToR2(localPath, r2Type);
      await deleteUploadedFile(result.file.path).catch(() => { /* best-effort temp cleanup */ });
      logger.info('Upload pushed to R2', { r2Key });

      // Create the Recording, then real Track documents in the Track collection
      // (NOT legacy embedded tracks) so the audio-extraction/waveform workers can
      // findById the track, set its url/duration/status, and emit progress.
      const recording = new Recording({ projectId, name: recordingName, duration: 0, status: 'ready' });
      await recording.save();

      const trackIds: Types.ObjectId[] = [];

      if (result.file.type === 'video') {
        const audioFileName = `${recordingName.replace(/\.[^/.]+$/, '')}.mp3`;
        const videoTrack = await Track.create({
          recordingId: recording._id, participantId: userId,
          sourceId: 'upload-video-1', sourceType: 'camera', sourceName: result.file.originalName,
          type: 'video', s3Key: r2Key, s3Bucket: R2_BUCKET, url: r2Key,
          size: result.file.size || 0, codec: 'h264', bitrate: 0, duration: 0,
          status: 'ready', format: result.file.mimeType || 'video/mp4',
          chunkIds: [], chunkCount: 0, qualityProfile: 'source', isOriginalQuality: true, hidden: false,
        });
        const audioTrack = await Track.create({
          recordingId: recording._id, participantId: userId,
          sourceId: 'upload-audio-1', sourceType: 'mic', sourceName: audioFileName,
          type: 'audio', s3Key: `pending-extraction/${randomUUID()}`, s3Bucket: R2_BUCKET, url: 'pending-extraction',
          size: 0, codec: 'mp3', bitrate: 128000, duration: 0,
          status: 'processing', format: 'audio/mpeg',
          chunkIds: [], chunkCount: 0, qualityProfile: 'high', isOriginalQuality: false, hidden: false,
        });
        trackIds.push(videoTrack._id as Types.ObjectId, audioTrack._id as Types.ObjectId);

        // Pass the R2 key — the extraction worker downloads from R2, extracts,
        // and re-uploads the audio to R2 (its isR2Key branch).
        await audioExtractionQueue.add({
          recordingId: String(recording._id),
          videoFilePath: r2Key,
          recordingName,
          trackId: String(audioTrack._id),
          userId,
        });
        logger.debug('Audio extraction job queued', { recordingId: String(recording._id), trackId: String(audioTrack._id) });
      } else {
        // audio (or unknown → treat as audio playback source)
        const audioTrack = await Track.create({
          recordingId: recording._id, participantId: userId,
          sourceId: 'upload-audio-1', sourceType: 'mic', sourceName: result.file.originalName,
          type: 'audio', s3Key: r2Key, s3Bucket: R2_BUCKET, url: r2Key,
          size: result.file.size || 0, codec: 'mp3', bitrate: 128000, duration: 0,
          status: 'ready', format: result.file.mimeType || 'audio/mpeg',
          chunkIds: [], chunkCount: 0, qualityProfile: 'source', isOriginalQuality: true, hidden: false,
        });
        trackIds.push(audioTrack._id as Types.ObjectId);
      }

      recording.trackIds = trackIds;
      await recording.save();

      logger.info('Recording created from upload', { recordingId: recording._id, tracks: trackIds.length });

      const project = await Project.findById(projectId);
      if (project) {
        project.recordings.push(recording._id as Types.ObjectId);
        await project.save();
      } else {
        logger.warn('Project not found for upload', { projectId });
      }

      if (result.file.type === 'audio') {
        const audioTrackId = String(trackIds[0]);

        const job = await waveformQueue.add({
          recordingId: String(recording._id),
          trackId: audioTrackId,
          audioFilePath: r2Key,
        });

        const waitingJobs = await waveformQueue.getWaiting();
        const queuePosition = waitingJobs.findIndex((j) => j.id === job.id) + 1;

        logger.debug('Waveform generation job queued', { recordingId: String(recording._id), queuePosition });

        if (queuePosition > 0) {
          emitToRecordingOwner('queue-position-update', {
            recordingId: String(recording._id),
            trackId: audioTrackId,
            position: queuePosition,
            queueType: 'waveform',
            status: `Waveform generation queued - Position #${queuePosition}`,
          });
        }
      }

      res.json({
        success: true,
        message: 'File uploaded successfully',
        recording: { id: recording._id, name: recording.name, file: result.file },
      });
    } catch (error) {
      logger.error('Upload error', error as Error);
      res.status(500).json({ error: 'Failed to upload file' });
    }
  }

  async uploadMultipleFiles(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { projectId } = req.body;

      if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }
      if (!projectId) { res.status(400).json({ error: 'Project ID is required' }); return; }
      if (!(await canUploadTo(userId, projectId, undefined))) {
        res.status(403).json({ error: 'You cannot upload into this project' }); return;
      }
      if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
        res.status(400).json({ error: 'No files uploaded' }); return;
      }
      const refusedStorage = await refuseStorage(userId, req.files.reduce((n, f) => n + f.size, 0));
      if (refusedStorage) { res.status(402).json({ error: refusedStorage, message: refusedStorage, limit: 'storage' }); return; }

      const project = await Project.findById(projectId);
      if (!project) { res.status(404).json({ error: 'Project not found' }); return; }

      const uploadedRecordings: UploadedRecordingSummary[] = [];

      for (const file of req.files) {
        const result = processUploadedFile(file);
        if (!result.success || !result.file) continue;

        const R2_BUCKET = process.env.R2_BUCKET_NAME || 'opus';

        // Push to R2 so multi-uploads are durable too (same as single upload).
        const localPath = path.join(process.cwd(), 'uploads', result.file.path);
        const r2Type = result.file.type === 'audio' ? 'audio' : 'video';
        const { key: r2Key } = await R2FileManager.uploadToR2(localPath, r2Type);
        await deleteUploadedFile(result.file.path).catch(() => { /* best-effort temp cleanup */ });

        const recording = new Recording({ projectId, name: result.file.originalName, duration: 0, status: 'ready' });
        await recording.save();
        const mTrackIds: Types.ObjectId[] = [];

        if (result.file.type === 'video') {
          const audioFileName = `${result.file.originalName.replace(/\.[^/.]+$/, '')}.mp3`;
          const videoTrack = await Track.create({
            recordingId: recording._id, participantId: userId,
            sourceId: 'upload-video-1', sourceType: 'camera', sourceName: result.file.originalName,
            type: 'video', s3Key: r2Key, s3Bucket: R2_BUCKET, url: r2Key,
            size: result.file.size || 0, codec: 'h264', bitrate: 0, duration: 0,
            status: 'ready', format: result.file.mimeType || 'video/mp4',
            chunkIds: [], chunkCount: 0, qualityProfile: 'source', isOriginalQuality: true, hidden: false,
          });
          const audioTrack = await Track.create({
            recordingId: recording._id, participantId: userId,
            sourceId: 'upload-audio-1', sourceType: 'mic', sourceName: audioFileName,
            type: 'audio', s3Key: `pending-extraction/${randomUUID()}`, s3Bucket: R2_BUCKET, url: 'pending-extraction',
            size: 0, codec: 'mp3', bitrate: 128000, duration: 0,
            status: 'processing', format: 'audio/mpeg',
            chunkIds: [], chunkCount: 0, qualityProfile: 'high', isOriginalQuality: false, hidden: false,
          });
          mTrackIds.push(videoTrack._id as Types.ObjectId, audioTrack._id as Types.ObjectId);
          await audioExtractionQueue.add({
            recordingId: String(recording._id),
            videoFilePath: r2Key,
            recordingName: result.file.originalName, trackId: String(audioTrack._id), userId,
          });
          logger.debug('Audio extraction job queued (multi-upload)', { recordingId: String(recording._id) });
        } else {
          const audioTrack = await Track.create({
            recordingId: recording._id, participantId: userId,
            sourceId: 'upload-audio-1', sourceType: 'mic', sourceName: result.file.originalName,
            type: 'audio', s3Key: r2Key, s3Bucket: R2_BUCKET, url: r2Key,
            size: result.file.size || 0, codec: 'mp3', bitrate: 128000, duration: 0,
            status: 'ready', format: result.file.mimeType || 'audio/mpeg',
            chunkIds: [], chunkCount: 0, qualityProfile: 'source', isOriginalQuality: true, hidden: false,
          });
          mTrackIds.push(audioTrack._id as Types.ObjectId);

          const job = await waveformQueue.add({ recordingId: String(recording._id), trackId: String(audioTrack._id), audioFilePath: r2Key });
          const waitingJobs = await waveformQueue.getWaiting();
          const queuePosition = waitingJobs.findIndex((j) => j.id === job.id) + 1;
          logger.debug('Waveform generation job queued (multi-upload)', { recordingId: String(recording._id), queuePosition });
          if (queuePosition > 0) {
            emitToRecordingOwner('queue-position-update', { recordingId: String(recording._id), trackId: String(audioTrack._id), position: queuePosition, queueType: 'waveform', status: `Waveform generation queued - Position #${queuePosition}` });
          }
        }

        recording.trackIds = mTrackIds;
        await recording.save();

        uploadedRecordings.push({ id: recording._id, name: recording.name, file: result.file });
      }

      await project.save();

      res.json({ success: true, message: `${uploadedRecordings.length} file(s) uploaded successfully`, recordings: uploadedRecordings });
    } catch (error) {
      logger.error('Multiple file upload error', error as Error);
      res.status(500).json({ error: 'Failed to upload files' });
    }
  }

  async deleteFile(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { trackId } = req.params;

      if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }

      const recording = await Recording.findOne({ 'tracks.id': trackId });
      if (!recording) { res.status(404).json({ error: 'File not found' }); return; }
      if (!(await ownsRecordingProject(recording.projectId, userId))) { res.status(403).json({ error: 'Not your file' }); return; }

      const track = recording.tracks.find((t) => t.id === trackId);
      if (!track) { res.status(404).json({ error: 'Track not found' }); return; }

      const deleted = await deleteUploadedFile(track.url);

      if (deleted) {
        recording.tracks = recording.tracks.filter((t) => t.id !== trackId);
        if (recording.tracks.length === 0) {
          await Recording.findByIdAndDelete(recording._id);
        } else {
          await recording.save();
        }
        res.json({ success: true, message: 'File deleted successfully' });
      } else {
        res.status(500).json({ error: 'Failed to delete file' });
      }
    } catch (error) {
      logger.error('Delete file error', error as Error);
      res.status(500).json({ error: 'Failed to delete file' });
    }
  }

  async getFileInfo(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { trackId } = req.params;

      if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }

      const recording = await Recording.findOne({ 'tracks.id': trackId });
      if (!recording) { res.status(404).json({ error: 'File not found' }); return; }
      if (!(await ownsRecordingProject(recording.projectId, userId))) { res.status(403).json({ error: 'Not your file' }); return; }

      const track = recording.tracks.find((t) => t.id === trackId);
      if (!track) { res.status(404).json({ error: 'Track not found' }); return; }

      const fileInfo = await getUploadedFileInfo(track.url);

      res.json({ success: true, file: { id: track.id, name: track.name, type: track.type, url: track.url, exists: fileInfo.exists, size: fileInfo.size } });
    } catch (error) {
      logger.error('Get file info error', error as Error);
      res.status(500).json({ error: 'Failed to get file info' });
    }
  }

  async downloadTrack(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { trackId } = req.params;

      if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }

      const recording = await Recording.findOne({ 'tracks.id': trackId });
      if (!recording) { res.status(404).json({ error: 'Track not found' }); return; }
      if (!(await ownsRecordingProject(recording.projectId, userId))) { res.status(403).json({ error: 'Not your file' }); return; }

      const track = recording.tracks.find((t) => t.id === trackId);
      if (!track) { res.status(404).json({ error: 'Track not found' }); return; }

      const filePath = path.join(process.cwd(), track.url);
      if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'File not found on disk' }); return; }

      const fileName = track.name || path.basename(filePath);
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Type', 'application/octet-stream');

      const fileStream = fs.createReadStream(filePath);
      res.on('close', () => { if (!fileStream.destroyed) fileStream.destroy(); });
      fileStream.pipe(res);
    } catch (error) {
      logger.error('Download track error', error as Error);
      res.status(500).json({ error: 'Failed to download track' });
    }
  }

  health(_req: Request, res: Response): void {
    res.json({ status: 'ok', service: 'upload', timestamp: new Date().toISOString() });
  }
}

export const uploadController = new UploadController();
