import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import fs from 'fs';
import path from 'path';
import { IChunk } from '../models/Chunk';
import { logger } from '../utils/logger';

const s3Client = new S3Client({
  region: 'us-east-1',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  forcePathStyle: true,
  requestHandler: {
    connectionTimeout: 30000,
    requestTimeout: 120000,
  },
  maxAttempts: 3,
});

const MIN_VIDEO_CHUNK_SIZE = 500 * 1024; // 500KB

export class ChunkDownloadService {
  static validateChunk(chunkPath: string): { valid: boolean; error?: string; size?: number } {
    try {
      if (!fs.existsSync(chunkPath)) return { valid: false, error: 'File does not exist' };

      const stats = fs.statSync(chunkPath);
      if (stats.size === 0) return { valid: false, error: 'File is empty (0 bytes)', size: 0 };
      if (stats.size > 500 * 1024 * 1024) return { valid: false, error: 'File too large (>500MB)', size: stats.size };

      const buffer = Buffer.alloc(100);
      const fd = fs.openSync(chunkPath, 'r');
      const bytesRead = fs.readSync(fd, buffer, 0, 100, 0);
      fs.closeSync(fd);

      const headerStr = buffer.slice(0, bytesRead).toString('utf8', 0, Math.min(20, bytesRead));
      if (headerStr.includes('<!DOCTYPE') || headerStr.includes('<html') || headerStr.includes('Error')) {
        return { valid: false, error: 'File appears to be HTML/text error, not WebM data', size: stats.size };
      }

      const isVideoChunk = chunkPath.includes('/camera/') || chunkPath.includes('/screen/');
      if (isVideoChunk && stats.size < MIN_VIDEO_CHUNK_SIZE) {
        return {
          valid: false,
          error: `Video chunk too small (${Math.round(stats.size / 1024)}KB < ${MIN_VIDEO_CHUNK_SIZE / 1024}KB) - likely corrupted`,
          size: stats.size,
        };
      }

      return { valid: true, size: stats.size };
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  static async downloadChunk(chunk: IChunk): Promise<string> {
    const command = new GetObjectCommand({ Bucket: chunk.s3Bucket, Key: chunk.s3Key });
    const response = await s3Client.send(command);

    if (!response.Body) throw new Error(`No body in response for chunk: ${chunk._id}`);

    const tempDir = path.join(process.cwd(), 'temp', 'chunks');
    if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

    const tempFilePath = path.join(tempDir, `${chunk._id}.webm`);
    const writeStream = fs.createWriteStream(tempFilePath);
    const readable = response.Body as Readable;

    await new Promise<void>((resolve, reject) => {
      readable.pipe(writeStream);
      writeStream.on('finish', resolve);
      writeStream.on('error', reject);
    });

    return tempFilePath;
  }

  static async downloadAllChunks(
    chunks: IChunk[],
    onProgress?: (downloaded: number, total: number) => void
  ): Promise<{ chunkPaths: string[]; chunkDocs: IChunk[] }> {
    const chunkPaths: string[] = [];
    const validChunkDocs: IChunk[] = [];
    const sortedChunks = [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex);

    for (let i = 0; i < sortedChunks.length; i++) {
      const chunk = sortedChunks[i];
      try {
        const chunkPath = await this.downloadChunk(chunk);
        const validation = this.validateChunk(chunkPath);

        if (!validation.valid) {
          logger.error(`Chunk validation failed: ${chunk._id} — ${validation.error}`);
          chunk.isValid = false;
          chunk.validationError = validation.error;
          chunk.validatedAt = new Date();
          await chunk.save();
          if (fs.existsSync(chunkPath)) fs.unlinkSync(chunkPath);
          continue;
        }

        chunk.isValid = true;
        chunk.validatedAt = new Date();
        await chunk.save();

        chunkPaths.push(chunkPath);
        validChunkDocs.push(chunk);
        if (onProgress) onProgress(i + 1, sortedChunks.length);
      } catch (error) {
        logger.error(`Failed to download chunk ${chunk._id}, skipping`, error as Error);
      }
    }

    logger.debug('Chunks downloaded', { valid: chunkPaths.length, total: sortedChunks.length });
    return { chunkPaths, chunkDocs: validChunkDocs };
  }

  static async cleanupChunks(chunkPaths: string[]): Promise<void> {
    for (const chunkPath of chunkPaths) {
      try {
        if (fs.existsSync(chunkPath)) fs.unlinkSync(chunkPath);
      } catch (error) {
        logger.warn(`Failed to delete chunk: ${chunkPath}`, { error: (error as Error).message });
      }
    }
  }
}
