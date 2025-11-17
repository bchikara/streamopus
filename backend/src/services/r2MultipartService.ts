import {
  S3Client,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  ListPartsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MultipartUpload } from '../models/MultipartUpload';
import { v4 as uuidv4 } from 'uuid';

// Initialize S3 client for R2
const s3Client = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  forcePathStyle: true,
});

const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'opus';

export interface InitiateUploadParams {
  userId: string;
  projectId: string;
  fileName: string;
  fileSize: number;
  fileType: 'video' | 'audio' | 'image';
  mimeType: string;
  totalParts: number;
}

export interface GetPresignedUrlParams {
  uploadId: string;
  partNumber: number;
}

export interface CompletePartParams {
  uploadId: string;
  partNumber: number;
  ETag: string;
  size: number;
}

export interface FinalizeUploadParams {
  uploadId: string;
}

/**
 * R2 Multipart Upload Service
 * Handles large file uploads using S3-compatible multipart upload API
 */
export class R2MultipartService {
  /**
   * Step 1: Initiate multipart upload
   * Creates upload session in R2 and MongoDB
   */
  async initiateUpload(params: InitiateUploadParams) {
    const {
      userId,
      projectId,
      fileName,
      fileSize,
      fileType,
      mimeType,
      totalParts,
    } = params;

    try {
      // Generate unique key for R2
      const ext = fileName.split('.').pop();
      const uniqueId = uuidv4();
      const key = `uploads/${fileType}/${fileType}_${uniqueId}.${ext}`;

      console.log('[R2Multipart] Initiating upload:', {
        fileName,
        fileSize,
        fileType,
        totalParts,
        key,
      });

      // Create multipart upload in R2
      const command = new CreateMultipartUploadCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        ContentType: mimeType,
      });

      const response = await s3Client.send(command);

      if (!response.UploadId) {
        throw new Error('Failed to get upload ID from R2');
      }

      console.log('[R2Multipart] R2 upload initiated:', {
        uploadId: response.UploadId,
        key: response.Key,
      });

      // Create record in MongoDB
      const upload = new MultipartUpload({
        userId,
        projectId,
        uploadId: response.UploadId,
        key: response.Key!,
        bucket: BUCKET_NAME,
        fileName,
        fileSize,
        fileType,
        mimeType,
        totalParts,
        completedParts: [],
        status: 'uploading',
      });

      await upload.save();

      console.log('[R2Multipart] MongoDB record created:', upload._id);

      return {
        success: true,
        message: 'Multipart upload initiated successfully',
        uploadId: response.UploadId,
        key: response.Key!,
        mongoId: String(upload._id),
        totalParts,
      };
    } catch (error: any) {
      console.error('[R2Multipart] Failed to initiate upload:', error);
      throw new Error(`Failed to initiate upload: ${error.message}`);
    }
  }

  /**
   * Step 2: Get presigned URL for uploading a part
   * Frontend will use this URL to upload chunk directly to R2
   */
  async getPresignedUploadUrl(params: GetPresignedUrlParams) {
    const { uploadId, partNumber } = params;

    try {
      // Get upload record from MongoDB
      const upload = await MultipartUpload.findOne({ uploadId });

      if (!upload) {
        throw new Error('Upload not found');
      }

      console.log('[R2Multipart] Generating presigned URL:', {
        uploadId,
        partNumber,
        key: upload.key,
      });

      // Create presigned URL for this part
      const command = new UploadPartCommand({
        Bucket: BUCKET_NAME,
        Key: upload.key,
        UploadId: uploadId,
        PartNumber: partNumber,
      });

      const url = await getSignedUrl(s3Client, command, {
        expiresIn: 3600, // 1 hour
      });

      console.log('[R2Multipart] Presigned URL generated for part', partNumber);

      return {
        success: true,
        message: 'Presigned URL generated successfully',
        url,
        partNumber,
        expiresIn: 3600,
      };
    } catch (error: any) {
      console.error('[R2Multipart] Failed to get presigned URL:', error);
      throw new Error(`Failed to get presigned URL: ${error.message}`);
    }
  }

  /**
   * Step 3: Mark part as completed
   * Frontend calls this after successfully uploading a part
   */
  async completePart(params: CompletePartParams) {
    const { uploadId, partNumber, ETag, size } = params;

    try {
      const upload = await MultipartUpload.findOne({ uploadId });

      if (!upload) {
        throw new Error('Upload not found');
      }

      console.log('[R2Multipart] Marking part as completed:', {
        uploadId,
        partNumber,
        ETag,
        size,
      });

      // Check if part already completed (prevent duplicates)
      const existingPart = upload.completedParts.find(
        (p) => p.partNumber === partNumber
      );

      if (existingPart) {
        console.log('[R2Multipart] Part already completed:', partNumber);
        return {
          success: true,
          message: 'Part already completed',
          progress: upload.getProgress(),
        };
      }

      // Add part to completed list
      upload.completedParts.push({
        partNumber,
        ETag,
        size,
        uploadedAt: new Date(),
      });

      await upload.save();

      const progress = upload.getProgress();
      const uploadedSize = upload.getUploadedSize();

      console.log('[R2Multipart] Part completed:', {
        partNumber,
        completedParts: upload.completedParts.length,
        totalParts: upload.totalParts,
        progress: `${progress.toFixed(1)}%`,
        uploadedSize,
      });

      return {
        success: true,
        message: 'Part uploaded successfully',
        partNumber,
        completedParts: upload.completedParts.length,
        totalParts: upload.totalParts,
        progress,
        uploadedSize,
        fileSize: upload.fileSize,
      };
    } catch (error: any) {
      console.error('[R2Multipart] Failed to complete part:', error);
      throw new Error(`Failed to complete part: ${error.message}`);
    }
  }

  /**
   * Step 4: Finalize multipart upload
   * Combines all parts into single file in R2
   */
  async finalizeUpload(params: FinalizeUploadParams) {
    const { uploadId } = params;

    try {
      const upload = await MultipartUpload.findOne({ uploadId });

      if (!upload) {
        throw new Error('Upload not found');
      }

      // Check if all parts are uploaded
      if (!upload.isComplete()) {
        throw new Error(
          `Upload incomplete: ${upload.completedParts.length}/${upload.totalParts} parts uploaded`
        );
      }

      console.log('[R2Multipart] Finalizing upload:', {
        uploadId,
        key: upload.key,
        parts: upload.completedParts.length,
      });

      // Sort parts by part number
      const parts = upload.completedParts
        .sort((a, b) => a.partNumber - b.partNumber)
        .map((p) => ({
          PartNumber: p.partNumber,
          ETag: p.ETag,
        }));

      // Complete multipart upload in R2
      const command = new CompleteMultipartUploadCommand({
        Bucket: BUCKET_NAME,
        Key: upload.key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: parts,
        },
      });

      const response = await s3Client.send(command);

      console.log('[R2Multipart] Upload finalized in R2:', {
        key: response.Key,
        location: response.Location,
        etag: response.ETag,
      });

      // Update MongoDB record
      upload.status = 'completed';
      upload.completedAt = new Date();
      await upload.save();

      console.log('[R2Multipart] ✅ Upload completed successfully');

      return {
        success: true,
        message: 'Upload completed successfully',
        key: upload.key,
        bucket: BUCKET_NAME,
        url: `https://${BUCKET_NAME}.r2.cloudflarestorage.com/${upload.key}`,
        fileName: upload.fileName,
        fileSize: upload.fileSize,
        fileType: upload.fileType,
      };
    } catch (error: any) {
      console.error('[R2Multipart] Failed to finalize upload:', error);

      // Mark as failed
      await MultipartUpload.findOneAndUpdate(
        { uploadId },
        {
          status: 'failed',
          error: error.message,
        }
      );

      throw new Error(`Failed to finalize upload: ${error.message}`);
    }
  }

  /**
   * Abort multipart upload
   * Cleanup partial upload from R2
   */
  async abortUpload(uploadId: string) {
    try {
      const upload = await MultipartUpload.findOne({ uploadId });

      if (!upload) {
        throw new Error('Upload not found');
      }

      console.log('[R2Multipart] Aborting upload:', { uploadId, key: upload.key });

      // Abort in R2
      const command = new AbortMultipartUploadCommand({
        Bucket: BUCKET_NAME,
        Key: upload.key,
        UploadId: uploadId,
      });

      await s3Client.send(command);

      // Update MongoDB
      upload.status = 'aborted';
      await upload.save();

      console.log('[R2Multipart] Upload aborted successfully');

      return {
        success: true,
        message: 'Upload aborted successfully',
      };
    } catch (error: any) {
      console.error('[R2Multipart] Failed to abort upload:', error);
      throw new Error(`Failed to abort upload: ${error.message}`);
    }
  }

  /**
   * Get upload status
   */
  async getUploadStatus(uploadId: string) {
    try {
      const upload = await MultipartUpload.findOne({ uploadId });

      if (!upload) {
        throw new Error('Upload not found');
      }

      return {
        success: true,
        status: upload.status,
        progress: upload.getProgress(),
        completedParts: upload.completedParts.length,
        totalParts: upload.totalParts,
        uploadedSize: upload.getUploadedSize(),
        fileSize: upload.fileSize,
        fileName: upload.fileName,
        error: upload.error,
      };
    } catch (error: any) {
      console.error('[R2Multipart] Failed to get upload status:', error);
      throw new Error(`Failed to get upload status: ${error.message}`);
    }
  }

  /**
   * Cleanup stale uploads (older than 24 hours)
   */
  async cleanupStaleUploads() {
    try {
      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const staleUploads = await MultipartUpload.find({
        status: { $in: ['pending', 'uploading'] },
        createdAt: { $lt: oneDayAgo },
      });

      console.log('[R2Multipart] Found', staleUploads.length, 'stale uploads');

      for (const upload of staleUploads) {
        try {
          await this.abortUpload(upload.uploadId);
        } catch (error) {
          console.error('[R2Multipart] Failed to abort stale upload:', upload.uploadId, error);
        }
      }

      return {
        success: true,
        cleaned: staleUploads.length,
      };
    } catch (error: any) {
      console.error('[R2Multipart] Failed to cleanup stale uploads:', error);
      throw new Error(`Failed to cleanup stale uploads: ${error.message}`);
    }
  }
}

// Export singleton instance
export const r2MultipartService = new R2MultipartService();
