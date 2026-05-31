import { Request, Response } from 'express';
import { processUploadedFile, deleteUploadedFile, getUploadedFileInfo } from '../services/uploadService';
import { Recording, Project, ITrack } from '../models/Project';
import { v4 as uuidv4 } from 'uuid';
import { Types } from 'mongoose';
import path from 'path';
import fs from 'fs';
import { audioExtractionQueue } from '../queues/audioExtractionQueue';
import { waveformQueue } from '../queues/waveformQueue';
import { logger } from '../utils/logger';
import type { UploadResult } from '../types/services';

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
      if (!req.file) {
        res.status(400).json({ error: 'No file uploaded' });
        return;
      }

      const result = processUploadedFile(req.file);
      if (!result.success || !result.file) {
        res.status(400).json({ error: result.message });
        return;
      }

      const recordingName = req.body.name || result.file.originalName;
      const primaryTrackId = uuidv4();
      const tracks: ITrack[] = [];

      if (result.file.type === 'video') {
        const videoTrackId = uuidv4();
        const audioTrackId = uuidv4();
        const audioFileName = `${recordingName.replace(/\.[^/.]+$/, '')}.mp3`;

        tracks.push({ id: videoTrackId, name: result.file.originalName, type: 'video', url: result.file.path, duration: 0, status: 'ready' });
        tracks.push({ id: audioTrackId, name: audioFileName, type: 'audio', url: '', duration: 0, status: 'processing' });
      } else if (result.file.type === 'audio') {
        tracks.push({ id: primaryTrackId, name: result.file.originalName, type: 'audio', url: result.file.path, duration: 0, status: 'ready' });
      } else {
        tracks.push({ id: primaryTrackId, name: result.file.originalName, type: 'video', url: result.file.path, duration: 0, status: 'ready' });
      }

      const recording = new Recording({ projectId, name: recordingName, duration: 0, tracks, status: 'ready' });
      await recording.save();

      logger.info('Recording created from upload', { recordingId: recording._id, tracks: recording.tracks.length });

      const project = await Project.findById(projectId);
      if (project) {
        project.recordings.push(recording._id as Types.ObjectId);
        await project.save();
      } else {
        logger.warn('Project not found for upload', { projectId });
      }

      if (result.file.type === 'video') {
        const videoTrack = tracks[0];
        const audioTrack = tracks[1];
        const videoFilePath = path.join(process.cwd(), 'uploads', videoTrack.url);

        await audioExtractionQueue.add({
          recordingId: String(recording._id),
          videoFilePath,
          recordingName,
          trackId: audioTrack.id,
          userId,
        });

        logger.debug('Audio extraction job queued', { recordingId: String(recording._id) });
      }

      if (result.file.type === 'audio') {
        const audioFilePath = path.join(process.cwd(), 'uploads', result.file.path);

        const job = await waveformQueue.add({
          recordingId: String(recording._id),
          trackId: primaryTrackId,
          audioFilePath,
        });

        const waitingJobs = await waveformQueue.getWaiting();
        const queuePosition = waitingJobs.findIndex((j) => j.id === job.id) + 1;

        logger.debug('Waveform generation job queued', { recordingId: String(recording._id), queuePosition });

        if (queuePosition > 0) {
          const { getIO } = await import('../services/socketService');
          const io = getIO();
          io.emit('queue-position-update', {
            recordingId: String(recording._id),
            trackId: primaryTrackId,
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
      const details = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: 'Failed to upload file', details });
    }
  }

  async uploadMultipleFiles(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      const { projectId } = req.body;

      if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }
      if (!projectId) { res.status(400).json({ error: 'Project ID is required' }); return; }
      if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
        res.status(400).json({ error: 'No files uploaded' }); return;
      }

      const project = await Project.findById(projectId);
      if (!project) { res.status(404).json({ error: 'Project not found' }); return; }

      const uploadedRecordings: UploadedRecordingSummary[] = [];

      for (const file of req.files) {
        const result = processUploadedFile(file);
        if (!result.success || !result.file) continue;

        const tracks: ITrack[] = [];

        if (result.file.type === 'video') {
          const videoTrackId = uuidv4();
          const audioTrackId = uuidv4();
          const audioFileName = `${result.file.originalName.replace(/\.[^/.]+$/, '')}.mp3`;
          tracks.push({ id: videoTrackId, name: result.file.originalName, type: 'video', url: result.file.path, duration: 0, status: 'ready' });
          tracks.push({ id: audioTrackId, name: audioFileName, type: 'audio', url: '', duration: 0, status: 'processing' });
        } else if (result.file.type === 'audio') {
          tracks.push({ id: uuidv4(), name: result.file.originalName, type: 'audio', url: result.file.path, duration: 0, status: 'ready' });
        } else {
          tracks.push({ id: uuidv4(), name: result.file.originalName, type: 'video', url: result.file.path, duration: 0, status: 'ready' });
        }

        const recording = new Recording({ projectId, name: result.file.originalName, duration: 0, tracks, status: 'ready' });
        await recording.save();
        project.recordings.push(recording._id as Types.ObjectId);

        if (result.file.type === 'video') {
          const videoTrack = tracks[0];
          const audioTrack = tracks[1];
          const videoFilePath = path.join(process.cwd(), 'uploads', videoTrack.url);
          await audioExtractionQueue.add({
            recordingId: String(recording._id), videoFilePath,
            recordingName: result.file.originalName, trackId: audioTrack.id, userId,
          });
          logger.debug('Audio extraction job queued (multi-upload)', { recordingId: String(recording._id) });
        }

        if (result.file.type === 'audio') {
          const audioTrack = tracks.find((t) => t.type === 'audio');
          if (audioTrack) {
            const audioFilePath = path.join(process.cwd(), 'uploads', result.file.path);
            const job = await waveformQueue.add({ recordingId: String(recording._id), trackId: audioTrack.id, audioFilePath });
            const waitingJobs = await waveformQueue.getWaiting();
            const queuePosition = waitingJobs.findIndex((j) => j.id === job.id) + 1;
            logger.debug('Waveform generation job queued (multi-upload)', { recordingId: String(recording._id), queuePosition });

            if (queuePosition > 0) {
              const { getIO } = await import('../services/socketService');
              const io = getIO();
              io.emit('queue-position-update', { recordingId: String(recording._id), trackId: audioTrack.id, position: queuePosition, queueType: 'waveform', status: `Waveform generation queued - Position #${queuePosition}` });
            }
          }
        }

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

      const track = recording.tracks.find((t) => t.id === trackId);
      if (!track) { res.status(404).json({ error: 'Track not found' }); return; }

      const filePath = path.join(process.cwd(), track.url);
      if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'File not found on disk' }); return; }

      const fileName = track.name || path.basename(filePath);
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Type', 'application/octet-stream');

      const fileStream = fs.createReadStream(filePath);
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
