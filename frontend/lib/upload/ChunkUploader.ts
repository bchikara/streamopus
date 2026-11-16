import { logger } from '@/lib/logger';
/**
 * ChunkUploader - Handles multipart upload to Cloudflare R2
 *
 * Features:
 * - Splits files into 5MB chunks
 * - Uploads up to 4 chunks in parallel
 * - Retry failed chunks with exponential backoff
 * - Pause/Resume functionality
 * - Persist state to localStorage for resume after page refresh
 */

import { apiOrigin } from '../api-config';

export interface ChunkUploadProgress {
  chunkIndex: number;
  partNumber: number;
  uploaded: number;
  total: number;
  status: 'pending' | 'uploading' | 'completed' | 'failed';
  error?: string;
  ETag?: string;
}

export interface UploadProgress {
  uploadId: string;
  fileName: string;
  fileSize: number;
  uploadedSize: number;
  progress: number;
  chunks: ChunkUploadProgress[];
  status: 'idle' | 'uploading' | 'paused' | 'completed' | 'failed' | 'cancelled';
  speed: number; // bytes per second
  eta: number; // seconds
}

export interface SavedUploadState {
  uploadId: string;
  mongoId: string | null;
  fileName: string;
  fileSize: number;
  chunks: ChunkUploadProgress[];
  uploadedBytes: number;
  timestamp: number;
}

export interface ChunkUploaderOptions {
  file: File;
  projectId: string;
  onProgress?: (progress: UploadProgress) => void;
  onComplete?: (result: { recordingId: string; key: string }) => void;
  onError?: (error: Error) => void;
  onResumePrompt?: (savedState: SavedUploadState, resume: () => void, startFresh: () => void) => void;
  chunkSize?: number; // default: 5MB
  maxConcurrent?: number; // default: 4
}

const CHUNK_SIZE = 5 * 1024 * 1024; // 5MB
const MAX_CONCURRENT_UPLOADS = 4;
const MAX_RETRIES = 3;
const RETRY_DELAY_BASE = 1000; // 1 second

export class ChunkUploader {
  private file: File;
  private projectId: string;
  private chunkSize: number;
  private maxConcurrent: number;
  private uploadId: string | null = null;
  private mongoId: string | null = null;
  private chunks: ChunkUploadProgress[] = [];
  private isPaused = false;
  private isCancelled = false;
  private hasErrored = false;
  private activeUploads = 0;
  private completedChunks = 0;
  private startTime = 0;
  private uploadedBytes = 0;

  private onProgress?: (progress: UploadProgress) => void;
  private onComplete?: (result: { recordingId: string; key: string }) => void;
  private onError?: (error: Error) => void;
  private onResumePrompt?: (savedState: SavedUploadState, resume: () => void, startFresh: () => void) => void;

  constructor(options: ChunkUploaderOptions) {
    this.file = options.file;
    this.projectId = options.projectId;
    this.chunkSize = options.chunkSize || CHUNK_SIZE;
    this.maxConcurrent = options.maxConcurrent || MAX_CONCURRENT_UPLOADS;
    this.onProgress = options.onProgress;
    this.onComplete = options.onComplete;
    this.onError = options.onError;
    this.onResumePrompt = options.onResumePrompt;

    this.initializeChunks();
  }

  /**
   * Initialize chunks array
   */
  private initializeChunks(): void {
    const totalChunks = Math.ceil(this.file.size / this.chunkSize);

    for (let i = 0; i < totalChunks; i++) {
      const start = i * this.chunkSize;
      const end = Math.min(start + this.chunkSize, this.file.size);

      this.chunks.push({
        chunkIndex: i,
        partNumber: i + 1, // S3 part numbers start at 1
        uploaded: 0,
        total: end - start,
        status: 'pending',
      });
    }

  }

  /**
   * Start the upload
   */
  async start(): Promise<void> {
    try {
      this.startTime = Date.now();
      this.isPaused = false;
      this.isCancelled = false;

      // Always start fresh - clear any saved state
      const savedState = this.loadState();
      if (savedState) {
        this.clearState();
      }

      // Initiate new multipart upload
      await this.initiateUpload();
      this.uploadNextChunks();
    } catch (error) {
      logger.error('[ChunkUploader] Failed to start upload:', error);
      this.handleError(error as Error);
    }
  }

  /**
   * Pause the upload
   */
  pause(): void {
    this.isPaused = true;
    this.saveState();
    this.emitProgress();
  }

  /**
   * Resume the upload
   */
  resume(): void {
    this.isPaused = false;
    this.uploadNextChunks();
  }

  /**
   * Cancel the upload
   */
  async cancel(): Promise<void> {
    this.isCancelled = true;
    this.isPaused = true;

    if (this.uploadId) {
      try {
        await this.abortUpload();
      } catch (error) {
        logger.error('[ChunkUploader] Failed to abort upload:', error);
      }
    }

    this.clearState();
    this.emitProgress();
  }

  /**
   * Initiate multipart upload with backend
   */
  private async initiateUpload(): Promise<void> {
    const data = await this.rest<{ success: boolean; message?: string; uploadId: string; mongoId: string }>('', 'POST', {
      projectId: this.projectId,
      fileName: this.file.name,
      fileSize: this.file.size,
      fileType: this.getFileType(),
      mimeType: this.file.type || 'application/octet-stream',
      totalParts: this.chunks.length,
    });
    if (!data.success) throw new Error(data.message || 'Could not start the upload');
    this.uploadId = data.uploadId;
    this.mongoId = data.mongoId;
    this.saveState();
  }


  /**
   * Upload next chunks in parallel
   */
  private uploadNextChunks(): void {
    if (this.isPaused || this.isCancelled) {
      return;
    }

    // Find pending chunks
    const pendingChunks = this.chunks.filter((c) => c.status === 'pending' || c.status === 'failed');

    // Upload up to maxConcurrent chunks
    while (this.activeUploads < this.maxConcurrent && pendingChunks.length > 0) {
      const chunk = pendingChunks.shift()!;
      this.uploadChunk(chunk);
    }

    // Check if all chunks are completed
    if (this.completedChunks === this.chunks.length) {
      this.finalizeUpload();
    }
  }

  /**
   * Upload a single chunk
   */
  private async uploadChunk(chunk: ChunkUploadProgress, retryCount = 0): Promise<void> {
    if (this.isPaused || this.isCancelled) {
      return;
    }

    this.activeUploads++;
    chunk.status = 'uploading';
    chunk.uploaded = 0;

    try {
      // Get presigned URL from backend
      const presignedUrl = await this.getPresignedUrl(chunk.partNumber);

      // Extract chunk from file
      const start = chunk.chunkIndex * this.chunkSize;
      const end = Math.min(start + this.chunkSize, this.file.size);
      const chunkBlob = this.file.slice(start, end);


      // Upload chunk to R2 via presigned URL
      const xhr = new XMLHttpRequest();

      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          const previousUploaded = chunk.uploaded;
          chunk.uploaded = e.loaded;
          this.uploadedBytes += e.loaded - previousUploaded;
          this.emitProgress();
        }
      });

      const uploadPromise = new Promise<string>((resolve, reject) => {
        xhr.addEventListener('load', () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            const etag = xhr.getResponseHeader('ETag');
            if (etag) {
              resolve(etag.replace(/"/g, '')); // Remove quotes from ETag
            } else {
              reject(new Error('No ETag in response'));
            }
          } else {
            reject(new Error(`Upload failed with status ${xhr.status}`));
          }
        });

        xhr.addEventListener('error', () => {
          reject(new Error('Network error during upload'));
        });

        xhr.addEventListener('abort', () => {
          reject(new Error('Upload aborted'));
        });

        xhr.open('PUT', presignedUrl);
        xhr.send(chunkBlob);
      });

      const ETag = await uploadPromise;

      // Mark chunk as completed in backend
      await this.completePart(chunk.partNumber, ETag, chunkBlob.size);

      chunk.status = 'completed';
      chunk.ETag = ETag;
      this.completedChunks++;
      this.activeUploads--;


      this.saveState();
      this.emitProgress();

      // Upload next chunk
      this.uploadNextChunks();
    } catch (error) {
      logger.error(`[ChunkUploader] ❌ Chunk ${chunk.partNumber} failed:`, error);

      this.activeUploads--;

      // Check if upload was not found (stale localStorage)
      if ((error as Error).message === 'UPLOAD_NOT_FOUND') {

        // Reset all state
        this.uploadId = null;
        this.mongoId = null;
        this.activeUploads = 0;
        this.completedChunks = 0;
        this.uploadedBytes = 0;
        this.initializeChunks(); // Reset chunks

        // Start fresh upload
        this.start();
        return;
      }

      // Retry with exponential backoff
      if (retryCount < MAX_RETRIES) {
        const delay = RETRY_DELAY_BASE * Math.pow(2, retryCount);

        setTimeout(() => {
          this.uploadChunk(chunk, retryCount + 1);
        }, delay);
      } else {
        chunk.status = 'failed';
        chunk.error = (error as Error).message;
        this.emitProgress();
        logger.error(`[ChunkUploader] Chunk ${chunk.partNumber} failed after ${MAX_RETRIES} retries`, error);
        this.handleError(new Error("Upload failed — please check your connection and try again."));
      }
    }
  }

  /**
   * Get presigned URL for chunk upload
   */
  private async getPresignedUrl(partNumber: number): Promise<string> {
    try {
      const data = await this.rest<{ success: boolean; message?: string; url: string }>(`/${encodeURIComponent(this.uploadId as string)}/part-url`, 'POST', { partNumber });
      if (!data.success) throw new Error(data.message || 'No upload address');
      return data.url;
    } catch (e) {
      // The upload is gone on the server (a stale saved state): start fresh.
      if ((e as { status?: number }).status === 404) { this.clearState(); throw new Error('UPLOAD_NOT_FOUND'); }
      throw e;
    }
  }


  /**
   * Mark chunk as completed in backend
   */
  private async completePart(partNumber: number, ETag: string, size: number): Promise<void> {
    await this.rest(`/${encodeURIComponent(this.uploadId as string)}/parts`, 'POST', { partNumber, ETag, size });
  }


  /**
   * Finalize multipart upload
   */
  private async finalizeUpload(): Promise<void> {

    try {
      const data = await this.rest<{ success: boolean; message?: string; key: string; recordingId: string }>(`/${encodeURIComponent(this.uploadId as string)}/finalize`, 'POST', {});
      if (!data.success) {
        throw new Error(data.message);
      }


      this.clearState();

      if (this.onComplete) {
        this.onComplete({
          recordingId: data.recordingId,
          key: data.key,
        });
      }

      this.emitProgress();
    } catch (error) {
      logger.error('[ChunkUploader] Failed to finalize upload:', error);
      this.handleError(error as Error);
    }
  }

  /**
   * Abort upload
   */
  private async abortUpload(): Promise<void> {
    if (!this.uploadId) return;
    await this.rest(`/${encodeURIComponent(this.uploadId)}`, 'DELETE');
  }

  /** The REST upload endpoints (/api/uploads/multipart), signed in by cookie. */
  private async rest<T = unknown>(path: string, method: string, body?: unknown): Promise<T> {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const res = await fetch(`${apiOrigin()}/api/uploads/multipart${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      credentials: 'include',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error((json as { message?: string }).message || `Upload request failed (${res.status})`), { status: res.status });
    return json as T;
  }


  /**
   * Get file type based on MIME type
   */
  private getFileType(): 'video' | 'audio' | 'image' {
    const mimeType = this.file.type.toLowerCase();

    if (mimeType.startsWith('video/')) {
      return 'video';
    } else if (mimeType.startsWith('audio/')) {
      return 'audio';
    } else if (mimeType.startsWith('image/')) {
      return 'image';
    }

    // Fallback to extension
    const ext = this.file.name.split('.').pop()?.toLowerCase() || '';

    if (['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(ext)) {
      return 'video';
    } else if (['mp3', 'wav', 'ogg', 'm4a', 'aac'].includes(ext)) {
      return 'audio';
    } else {
      return 'image';
    }
  }

  /**
   * Save state to localStorage
   */
  private saveState(): void {
    if (!this.uploadId) return;

    const state = {
      uploadId: this.uploadId,
      mongoId: this.mongoId,
      fileName: this.file.name,
      fileSize: this.file.size,
      chunks: this.chunks,
      uploadedBytes: this.uploadedBytes,
      timestamp: Date.now(),
    };

    localStorage.setItem(`upload_${this.uploadId}`, JSON.stringify(state));
  }

  /**
   * Load state from localStorage
   */
  private loadState(): SavedUploadState | null {
    // Try to find saved state for this file
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith('upload_')) {
        const state = JSON.parse(localStorage.getItem(key)!) as SavedUploadState;
        if (state.fileName === this.file.name && state.fileSize === this.file.size) {
          // Check if state is not too old (24 hours)
          if (Date.now() - state.timestamp < 24 * 60 * 60 * 1000) {
            return state;
          }
        }
      }
    }
    return null;
  }

  /**
   * Clear state from localStorage
   */
  private clearState(): void {
    if (this.uploadId) {
      localStorage.removeItem(`upload_${this.uploadId}`);
    }
  }

  /**
   * Emit progress update
   */
  private emitProgress(): void {
    if (!this.onProgress) return;

    const uploadedSize = this.uploadedBytes;
    const progress = (uploadedSize / this.file.size) * 100;

    // Calculate speed and ETA
    const elapsed = (Date.now() - this.startTime) / 1000; // seconds
    const speed = elapsed > 0 ? uploadedSize / elapsed : 0; // bytes per second
    const remaining = this.file.size - uploadedSize;
    const eta = speed > 0 ? remaining / speed : 0; // seconds

    let status: UploadProgress['status'] = 'idle';
    if (this.isCancelled) {
      status = 'cancelled';
    } else if (this.completedChunks === this.chunks.length) {
      status = 'completed';
    } else if (this.isPaused) {
      status = 'paused';
    } else if (this.activeUploads > 0) {
      status = 'uploading';
    } else if (this.chunks.some((c) => c.status === 'failed')) {
      status = 'failed';
    }

    this.onProgress({
      uploadId: this.uploadId || '',
      fileName: this.file.name,
      fileSize: this.file.size,
      uploadedSize,
      progress,
      chunks: this.chunks,
      status,
      speed,
      eta,
    });
  }

  /**
   * Handle upload error
   */
  private handleError(error: Error): void {
    logger.error('[ChunkUploader] Upload error:', error);
    // Surface only the FIRST failure — parallel chunks can each fail and would
    // otherwise fire one toast per chunk ("chunk 1/2/3/4 failed"). Stop further
    // work and report a single, user-facing error.
    if (this.hasErrored) return;
    this.hasErrored = true;
    this.isCancelled = true; // halt remaining/queued chunk uploads
    if (this.onError) {
      this.onError(error);
    }
  }
}