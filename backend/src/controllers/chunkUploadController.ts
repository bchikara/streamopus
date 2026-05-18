import { Request, Response } from 'express';
import { Readable } from 'stream';
import { r2DirectUploadService } from '../services/r2Service';
import { Chunk, IChunk } from '../models/Chunk';
import { chunkUploadQueue } from '../queues/chunkUploadQueue';
import { logger } from '../utils/logger';

export class ChunkUploadController {
  async uploadChunk(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No file uploaded' });
        return;
      }

      const {
        chunkId, participantId, streamType, timestamp, recordingId,
        sessionId, sourceId, chunkIndex, duration, sourceStartOffset,
        sessionStartTime, chunkStartTime, participantJoinTime, sessionOffset, participantOffset,
      } = req.body;

      if (!chunkId || !participantId || !streamType || !recordingId || !sessionId || !sourceId) {
        res.status(400).json({ error: 'Missing required fields' });
        return;
      }

      if (!file.buffer) {
        logger.error('Chunk upload - file buffer undefined, check multer storage config');
        res.status(500).json({ error: 'File buffer not available' });
        return;
      }

      const parsedIndex = parseInt(chunkIndex || '0');

      const existing = await Chunk.findOne({
        tempRecordingId: recordingId,
        participantId,
        sourceId,
        chunkIndex: parsedIndex,
      });

      if (existing) {
        res.status(200).json({ success: true, message: 'Chunk already exists', chunkId });
        return;
      }

      const key = `chunks/${recordingId}/${participantId}/${sourceId}/${parsedIndex}.webm`;

      const uploadResult = await r2DirectUploadService.uploadFile({
        fileName: `${parsedIndex}.webm`,
        fileType: streamType === 'audio' ? 'audio' : 'video',
        mimeType: file.mimetype || 'video/webm',
        stream: Readable.from(file.buffer),
        fileSize: file.size,
        customKey: key,
      });

      if (!uploadResult.success) {
        logger.error('Chunk upload - R2 upload failed', { key });
        res.status(500).json({ error: 'Failed to upload to R2' });
        return;
      }

      const sourceType = streamType === 'screen' ? 'screen' : streamType === 'camera' ? 'camera' : 'mic';
      const isAudioOnly = streamType === 'audio';

      const chunk = new Chunk({
        recordingId: null,
        tempRecordingId: recordingId,
        sessionId,
        participantId,
        sourceId,
        s3Bucket: process.env.R2_BUCKET_NAME || 'opus-recordings',
        s3Key: key,
        size: file.size,
        chunkIndex: parsedIndex,
        timestamp: parseFloat(timestamp || Date.now().toString()),
        duration: parseInt(duration || '10000'),
        sourceStartOffset: parseInt(sourceStartOffset || '0'),
        sessionStartTime: sessionStartTime ? parseFloat(sessionStartTime) : undefined,
        chunkStartTime: chunkStartTime ? parseFloat(chunkStartTime) : undefined,
        participantJoinTime: participantJoinTime ? parseFloat(participantJoinTime) : undefined,
        sessionOffset: sessionOffset ? parseInt(sessionOffset) : undefined,
        participantOffset: participantOffset ? parseInt(participantOffset) : undefined,
        sourceType: sourceType as IChunk['sourceType'],
        streamType: isAudioOnly ? 'audio' : 'audio-video',
        uploadStatus: 'completed',
        uploadedAt: new Date(),
        uploadRetryCount: 0,
        isValid: true,
        retentionPolicy: 'delete-after-processing',
      });

      await chunk.save();

      try {
        await chunkUploadQueue.add('track-chunk', {
          tempRecordingId: recordingId,
          chunkId,
          sessionId,
          participantId,
          sourceId,
          chunkIndex: parsedIndex,
          streamType,
        });
      } catch (queueError) {
        logger.warn('Failed to queue chunk tracking job', { chunkId, error: (queueError as Error).message });
      }

      res.status(200).json({ success: true, message: 'Chunk uploaded successfully', chunkId, s3Key: key });
    } catch (error) {
      logger.error('Chunk upload failed', error as Error);
      res.status(500).json({
        error: 'Failed to upload chunk',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  async health(_req: Request, res: Response): Promise<void> {
    res.status(200).json({ success: true, message: 'Chunk upload service is running' });
  }
}

export const chunkUploadController = new ChunkUploadController();
