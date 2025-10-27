import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

const stat = promisify(fs.stat);
const open = promisify(fs.open);
const read = promisify(fs.read);
const close = promisify(fs.close);

export interface FileInfo {
  size: number;
  mimeType: string;
  exists: boolean;
}

export interface ReadChunkResult {
  buffer: Buffer;
  bytesRead: number;
}

/**
 * Storage Service - Abstraction layer for file operations
 * Easy to swap with S3 or other cloud storage later
 */
export class StorageService {
  private uploadsDir: string;

  constructor(uploadsDir: string = path.join(process.cwd(), 'uploads')) {
    this.uploadsDir = uploadsDir;
  }

  /**
   * Get file information (size, mime type, existence)
   */
  async getFileInfo(filePath: string): Promise<FileInfo> {
    try {
      const fullPath = this.getFullPath(filePath);
      const stats = await stat(fullPath);

      return {
        size: stats.size,
        mimeType: this.getMimeType(fullPath),
        exists: true
      };
    } catch (error) {
      return {
        size: 0,
        mimeType: 'application/octet-stream',
        exists: false
      };
    }
  }

  /**
   * Read a specific chunk of the file
   * @param filePath - Relative path to the file
   * @param start - Start byte position
   * @param end - End byte position
   */
  async readChunk(filePath: string, start: number, end: number): Promise<ReadChunkResult> {
    const fullPath = this.getFullPath(filePath);
    const chunkSize = end - start + 1;
    const buffer = Buffer.alloc(chunkSize);

    let fileHandle: number | null = null;

    try {
      fileHandle = await open(fullPath, 'r');
      const { bytesRead } = await read(fileHandle, buffer, 0, chunkSize, start);

      return {
        buffer: buffer.slice(0, bytesRead),
        bytesRead
      };
    } finally {
      if (fileHandle !== null) {
        await close(fileHandle);
      }
    }
  }

  /**
   * Create a read stream for the file
   * @param filePath - Relative path to the file
   * @param start - Start byte position
   * @param end - End byte position
   */
  createReadStream(filePath: string, start?: number, end?: number): fs.ReadStream {
    const fullPath = this.getFullPath(filePath);
    return fs.createReadStream(fullPath, { start, end });
  }

  /**
   * Check if file exists
   */
  async fileExists(filePath: string): Promise<boolean> {
    try {
      const fullPath = this.getFullPath(filePath);
      await stat(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get full path from relative path
   */
  private getFullPath(filePath: string): string {
    // If filePath is already absolute, use it
    if (path.isAbsolute(filePath)) {
      return filePath;
    }

    // Strip 'uploads/' prefix if it exists to avoid double 'uploads' directory
    // Database stores paths like "uploads/audio/file.wav"
    // But uploadsDir already points to the uploads directory
    let normalizedPath = filePath;
    if (filePath.startsWith('uploads/') || filePath.startsWith('uploads\\')) {
      normalizedPath = filePath.substring(8); // Remove 'uploads/' prefix
    }

    // Otherwise, resolve relative to uploads directory
    return path.join(this.uploadsDir, normalizedPath);
  }

  /**
   * Get MIME type from file extension
   */
  private getMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();

    const mimeTypes: Record<string, string> = {
      // Audio
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.m4a': 'audio/mp4',
      '.aac': 'audio/aac',
      '.ogg': 'audio/ogg',
      '.flac': 'audio/flac',

      // Video
      '.mp4': 'video/mp4',
      '.mov': 'video/quicktime',
      '.avi': 'video/x-msvideo',
      '.mkv': 'video/x-matroska',
      '.webm': 'video/webm',
      '.m4v': 'video/x-m4v',
    };

    return mimeTypes[ext] || 'application/octet-stream';
  }
}

// Export singleton instance
export const storageService = new StorageService();
