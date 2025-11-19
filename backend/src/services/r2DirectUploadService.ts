import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { v4 as uuidv4 } from 'uuid';
import { Readable } from 'stream';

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

export interface DirectUploadParams {
  fileName: string;
  fileType: 'video' | 'audio' | 'image';
  mimeType: string;
  stream: Readable;
  fileSize: number;
  customKey?: string; // ✅ NEW: Allow custom key for chunk uploads
}

/**
 * R2 Direct Upload Service
 * Handles direct uploads to R2 for files < 10MB
 */
export class R2DirectUploadService {
  /**
   * Upload file directly to R2
   */
  async uploadFile(params: DirectUploadParams): Promise<{
    success: boolean;
    key: string;
    url: string;
    size: number;
  }> {
    const { fileName, fileType, mimeType, stream, fileSize, customKey } = params;

    try {
      // Use custom key if provided (for chunk uploads), otherwise generate unique key
      let key: string;
      if (customKey) {
        key = customKey;
      } else {
        const ext = fileName.split('.').pop() || '';
        const uniqueId = uuidv4();
        key = `uploads/${fileType}/${fileType}_${uniqueId}.${ext}`;
      }

      console.log('[R2DirectUpload] Uploading file:', {
        fileName,
        fileType,
        fileSize,
        key,
        customKey: customKey ? 'yes' : 'no',
      });

      // Convert stream to buffer
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
      }
      const buffer = Buffer.concat(chunks);

      // Upload to R2
      const command = new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
        ContentLength: fileSize,
      });

      await s3Client.send(command);

      console.log('[R2DirectUpload] ✅ File uploaded to R2:', key);

      // Generate public URL
      const url = `https://${BUCKET_NAME}.r2.cloudflarestorage.com/${key}`;

      return {
        success: true,
        key,
        url,
        size: fileSize,
      };
    } catch (error: any) {
      console.error('[R2DirectUpload] Failed to upload file:', error);
      throw new Error(`Failed to upload to R2: ${error.message}`);
    }
  }

  /**
   * Get presigned URL for downloading file
   */
  async getPresignedDownloadUrl(key: string, expiresIn: number = 3600): Promise<string> {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      });

      const url = await getSignedUrl(s3Client, command, { expiresIn });
      return url;
    } catch (error: any) {
      console.error('[R2DirectUpload] Failed to get presigned URL:', error);
      throw new Error(`Failed to get presigned URL: ${error.message}`);
    }
  }

  /**
   * Delete file from R2
   */
  async deleteFile(key: string): Promise<boolean> {
    try {
      const command = new DeleteObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      });

      await s3Client.send(command);
      console.log('[R2DirectUpload] File deleted from R2:', key);
      return true;
    } catch (error: any) {
      console.error('[R2DirectUpload] Failed to delete file:', error);
      return false;
    }
  }

  /**
   * Get public URL for file
   */
  getPublicUrl(key: string): string {
    return `https://${BUCKET_NAME}.r2.cloudflarestorage.com/${key}`;
  }
}

// Export singleton instance
export const r2DirectUploadService = new R2DirectUploadService();
