import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';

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

/**
 * R2 File Manager Service
 * Handles downloading files from R2 to temp storage and uploading back to R2
 */
export class R2FileManager {
  private static tempDir = path.join(process.cwd(), 'temp');

  /**
   * Ensure temp directory exists
   */
  private static async ensureTempDir(): Promise<void> {
    try {
      await fs.mkdir(this.tempDir, { recursive: true });
    } catch (error) {
      console.error('[R2FileManager] Failed to create temp directory:', error);
      throw error;
    }
  }

  /**
   * Download file from R2 to temp directory
   * @param r2Key - R2 object key (e.g., "uploads/video/video_uuid.mp4")
   * @returns Local file path in temp directory
   */
  static async downloadFromR2(r2Key: string): Promise<string> {
    try {
      await this.ensureTempDir();

      console.log('[R2FileManager] Downloading file from R2:', r2Key);

      // Generate temp file path
      const ext = path.extname(r2Key);
      const tempFileName = `${uuidv4()}${ext}`;
      const localPath = path.join(this.tempDir, tempFileName);

      // Download from R2
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: r2Key,
      });

      const response = await s3Client.send(command);

      if (!response.Body) {
        throw new Error('Empty response from R2');
      }

      // Stream to local file
      const writeStream = createWriteStream(localPath);
      await pipeline(response.Body as any, writeStream);

      console.log('[R2FileManager] ✅ File downloaded to:', localPath);

      return localPath;
    } catch (error: any) {
      console.error('[R2FileManager] Failed to download from R2:', error);
      throw new Error(`Failed to download file from R2: ${error.message}`);
    }
  }

  /**
   * Upload file from local path to R2
   * @param localPath - Local file path
   * @param fileType - File type (video, audio, image)
   * @returns R2 key and public URL
   */
  static async uploadToR2(
    localPath: string,
    fileType: 'video' | 'audio' | 'image'
  ): Promise<{ key: string; url: string }> {
    try {
      console.log('[R2FileManager] Uploading file to R2:', localPath);

      // Read file
      const fileBuffer = await fs.readFile(localPath);

      // Generate R2 key
      const ext = path.extname(localPath);
      const uniqueId = uuidv4();
      const key = `uploads/${fileType}/${fileType}_${uniqueId}${ext}`;

      // Determine MIME type
      const mimeTypes: Record<string, string> = {
        '.mp4': 'video/mp4',
        '.mov': 'video/quicktime',
        '.avi': 'video/x-msvideo',
        '.webm': 'video/webm',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.m4a': 'audio/mp4',
        '.aac': 'audio/aac',
        '.ogg': 'audio/ogg',
        '.flac': 'audio/flac',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
      };

      const mimeType = mimeTypes[ext.toLowerCase()] || 'application/octet-stream';

      // Upload to R2
      const command = new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        Body: fileBuffer,
        ContentType: mimeType,
        ContentLength: fileBuffer.length,
      });

      await s3Client.send(command);

      const url = `https://${BUCKET_NAME}.r2.cloudflarestorage.com/${key}`;

      console.log('[R2FileManager] ✅ File uploaded to R2:', key);

      return { key, url };
    } catch (error: any) {
      console.error('[R2FileManager] Failed to upload to R2:', error);
      throw new Error(`Failed to upload file to R2: ${error.message}`);
    }
  }

  /**
   * Delete temp file
   * @param localPath - Local file path to delete
   */
  static async deleteTempFile(localPath: string): Promise<void> {
    try {
      await fs.unlink(localPath);
      console.log('[R2FileManager] 🗑️  Deleted temp file:', localPath);
    } catch (error) {
      console.warn('[R2FileManager] ⚠️  Failed to delete temp file:', localPath, error);
      // Don't throw - temp file cleanup is not critical
    }
  }

  /**
   * Clean up old temp files (older than 1 hour)
   */
  static async cleanupOldTempFiles(): Promise<void> {
    try {
      await this.ensureTempDir();

      const files = await fs.readdir(this.tempDir);
      const now = Date.now();
      const oneHour = 60 * 60 * 1000;

      let cleanedCount = 0;

      for (const file of files) {
        const filePath = path.join(this.tempDir, file);
        const stats = await fs.stat(filePath);

        // Only delete files, not directories
        if (stats.isFile() && now - stats.mtimeMs > oneHour) {
          await fs.unlink(filePath);
          cleanedCount++;
        }
      }

      if (cleanedCount > 0) {
        console.log(`[R2FileManager] 🧹 Cleaned up ${cleanedCount} old temp files`);
      }
    } catch (error) {
      console.warn('[R2FileManager] ⚠️  Failed to cleanup temp files:', error);
      // Don't throw - cleanup is not critical
    }
  }
}

// Auto-cleanup old temp files on startup
R2FileManager.cleanupOldTempFiles();

// Auto-cleanup every hour
setInterval(() => {
  R2FileManager.cleanupOldTempFiles();
}, 60 * 60 * 1000);
