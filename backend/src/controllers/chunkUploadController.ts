import { Request, Response } from 'express';
import { r2DirectUploadService } from '../services/r2DirectUploadService';
import { Chunk } from '../models/Chunk';
import { chunkUploadQueue } from '../queues/chunkUploadQueue';

/**
 * Chunk Upload Controller - Handles recording chunk uploads
 *
 * Flow:
 * 1. Receive chunk blob from frontend
 * 2. Upload to Cloudflare R2
 * 3. Create Chunk document in MongoDB
 * 4. Queue for processing/stitching
 */
export class ChunkUploadController {
  /**
   * Upload a recording chunk
   * POST /api/upload/chunk
   *
   * Expects FormData with:
   * - file: Blob (the chunk data)
   * - chunkId: string
   * - participantId: string
   * - streamType: string
   * - timestamp: number
   * - recordingId: string
   * - sessionId: string
   * - sourceId: string
   * - chunkIndex: number
   * - duration: number
   * - sourceStartOffset: number
   * - sessionStartTime?: number
   * - chunkStartTime?: number
   * - participantJoinTime?: number
   * - sessionOffset?: number
   * - participantOffset?: number
   */
  async uploadChunk(req: Request, res: Response): Promise<void> {
    try {
      console.log('[ChunkUpload] Chunk upload request received');

      const userId = (req as any).user?.userId;
      if (!userId) {
        console.error('[ChunkUpload] ❌ Unauthorized - no user ID');
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      // Get file from multer
      const file = req.file;
      if (!file) {
        console.error('[ChunkUpload] ❌ No file in request');
        res.status(400).json({ error: 'No file uploaded' });
        return;
      }

      // Extract metadata from form data
      const {
        chunkId,
        participantId,
        streamType,
        timestamp,
        recordingId,
        sessionId,
        sourceId,
        chunkIndex,
        duration,
        sourceStartOffset,
        sessionStartTime,
        chunkStartTime,
        participantJoinTime,
        sessionOffset,
        participantOffset,
      } = req.body;

      // Validate required fields
      if (!chunkId || !participantId || !streamType || !recordingId || !sessionId || !sourceId) {
        console.error('[ChunkUpload] ❌ Missing required fields');
        res.status(400).json({ error: 'Missing required fields' });
        return;
      }

      console.log('[ChunkUpload] Processing chunk:', {
        chunkId,
        participantId,
        streamType,
        tempRecordingId: recordingId, // ✅ This is a temporary string ID, not ObjectId
        size: file.size,
        chunkIndex: parseInt(chunkIndex || '0'),
      });

      // Check if chunk already exists (prevent duplicates)
      // ✅ Use tempRecordingId (string) instead of recordingId (ObjectId)
      const existing = await Chunk.findOne({
        tempRecordingId: recordingId, // ✅ Query by temp string ID
        participantId,
        sourceId,
        chunkIndex: parseInt(chunkIndex || '0'),
      });

      if (existing) {
        console.log('[ChunkUpload] ⚠️  Chunk already exists, skipping upload:', chunkId);
        res.status(200).json({
          success: true,
          message: 'Chunk already exists',
          chunkId,
        });
        return;
      }

      // Determine file extension based on stream type
      const ext = streamType === 'audio' ? 'webm' : 'webm'; // All chunks are WebM

      // Generate R2 key using temp recording ID
      const key = `chunks/${recordingId}/${participantId}/${sourceId}/${chunkIndex}.${ext}`;

      console.log('[ChunkUpload] Uploading chunk to R2:', {
        key,
        tempRecordingId: recordingId,
        participantId,
        sourceId,
        chunkIndex
      });

      // Verify file buffer exists (should be present with memory storage)
      if (!file.buffer) {
        console.error('[ChunkUpload] ❌ File buffer is undefined. Is multer using memory storage?');
        res.status(500).json({ error: 'File buffer not available' });
        return;
      }

      // Upload to Cloudflare R2
      const { Readable } = require('stream');
      const stream = Readable.from(file.buffer);

      const uploadResult = await r2DirectUploadService.uploadFile({
        fileName: `${chunkIndex}.${ext}`,
        fileType: streamType === 'audio' ? 'audio' : 'video',
        mimeType: file.mimetype || 'video/webm',
        stream,
        fileSize: file.size,
        customKey: key, // ✅ Pass the custom key we generated above
      });

      if (!uploadResult.success) {
        console.error('[ChunkUpload] ❌ R2 upload failed');
        res.status(500).json({ error: 'Failed to upload to R2' });
        return;
      }

      console.log('[ChunkUpload] ✅ Chunk uploaded to R2');

      // Map streamType to sourceType
      const sourceType = streamType === 'screen' ? 'screen' :
                        streamType === 'camera' ? 'camera' : 'mic';

      // Create chunk document
      // ✅ recordingId will be set later during finalization when Recording document is created
      const chunk = new Chunk({
        recordingId: null, // ✅ Will be linked later during finalization
        tempRecordingId: recordingId, // ✅ Frontend's temporary ID for correlation
        sessionId,
        participantId,
        sourceId,
        s3Bucket: process.env.R2_BUCKET_NAME || 'opus-recordings',
        s3Key: key,
        size: file.size,
        chunkIndex: parseInt(chunkIndex || '0'),
        timestamp: parseFloat(timestamp || Date.now().toString()),
        duration: parseInt(duration || '10000'),
        sourceStartOffset: parseInt(sourceStartOffset || '0'),
        sessionStartTime: sessionStartTime ? parseFloat(sessionStartTime) : undefined,
        chunkStartTime: chunkStartTime ? parseFloat(chunkStartTime) : undefined,
        participantJoinTime: participantJoinTime ? parseFloat(participantJoinTime) : undefined,
        sessionOffset: sessionOffset ? parseInt(sessionOffset) : undefined,
        participantOffset: participantOffset ? parseInt(participantOffset) : undefined,
        sourceType: sourceType as any,
        streamType: streamType.includes('audio') || streamType === 'audio' ? 'audio' :
                   streamType.includes('video') || streamType === 'camera' || streamType === 'screen' ? 'audio-video' : 'audio',
        uploadStatus: 'completed',
        uploadedAt: new Date(),
        uploadRetryCount: 0,
        isValid: true,
        retentionPolicy: 'delete-after-processing',
      });

      await chunk.save();

      console.log('[ChunkUpload] ✅ Chunk document created:', {
        _id: chunk._id,
        tempRecordingId: chunk.tempRecordingId,
        participantId: chunk.participantId,
        sourceId: chunk.sourceId,
        chunkIndex: chunk.chunkIndex,
        size: chunk.size,
        s3Key: chunk.s3Key
      });

      // Add to chunk upload queue for tracking
      try {
        await chunkUploadQueue.add('track-chunk', {
          tempRecordingId: recordingId, // ✅ Use temp ID for tracking
          chunkId,
          sessionId,
          participantId,
          sourceId,
          chunkIndex: parseInt(chunkIndex || '0'),
          streamType,
        });
        console.log('[ChunkUpload] ✅ Chunk tracking job queued');
      } catch (queueError) {
        console.error('[ChunkUpload] ⚠️  Failed to queue chunk tracking:', queueError);
        // Don't fail the request - chunk is already uploaded
      }

      res.status(200).json({
        success: true,
        message: 'Chunk uploaded successfully',
        chunkId,
        s3Key: key,
      });

    } catch (error) {
      console.error('[ChunkUpload] ❌ Upload failed:', error);
      res.status(500).json({
        error: 'Failed to upload chunk',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  /**
   * Health check
   */
  async health(req: Request, res: Response): Promise<void> {
    res.status(200).json({
      success: true,
      message: 'Chunk upload service is running',
    });
  }
}

export const chunkUploadController = new ChunkUploadController();
