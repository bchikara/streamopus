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

import { getGraphQLUrl } from '../api-config';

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

export interface ChunkUploaderOptions {
  file: File;
  projectId: string;
  onProgress?: (progress: UploadProgress) => void;
  onComplete?: (result: { recordingId: string; key: string }) => void;
  onError?: (error: Error) => void;
  onResumePrompt?: (savedState: any, resume: () => void, startFresh: () => void) => void;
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
  private activeUploads = 0;
  private completedChunks = 0;
  private startTime = 0;
  private uploadedBytes = 0;

  private onProgress?: (progress: UploadProgress) => void;
  private onComplete?: (result: { recordingId: string; key: string }) => void;
  private onError?: (error: Error) => void;
  private onResumePrompt?: (savedState: any, resume: () => void, startFresh: () => void) => void;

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

    console.log(`[ChunkUploader] Initialized ${totalChunks} chunks for file:`, {
      fileName: this.file.name,
      fileSize: this.file.size,
      chunkSize: this.chunkSize,
    });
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
        console.log('[ChunkUploader] Clearing saved state, starting fresh');
        this.clearState();
      }

      // Initiate new multipart upload
      await this.initiateUpload();
      this.uploadNextChunks();
    } catch (error) {
      console.error('[ChunkUploader] Failed to start upload:', error);
      this.handleError(error as Error);
    }
  }

  /**
   * Pause the upload
   */
  pause(): void {
    console.log('[ChunkUploader] Pausing upload');
    this.isPaused = true;
    this.saveState();
    this.emitProgress();
  }

  /**
   * Resume the upload
   */
  resume(): void {
    console.log('[ChunkUploader] Resuming upload');
    this.isPaused = false;
    this.uploadNextChunks();
  }

  /**
   * Cancel the upload
   */
  async cancel(): Promise<void> {
    console.log('[ChunkUploader] Cancelling upload');
    this.isCancelled = true;
    this.isPaused = true;

    if (this.uploadId) {
      try {
        await this.abortUpload();
      } catch (error) {
        console.error('[ChunkUploader] Failed to abort upload:', error);
      }
    }

    this.clearState();
    this.emitProgress();
  }

  /**
   * Initiate multipart upload with backend
   */
  private async initiateUpload(): Promise<void> {
    const fileType = this.getFileType();
    const totalParts = this.chunks.length;

    console.log('[ChunkUploader] Initiating multipart upload:', {
      fileName: this.file.name,
      fileSize: this.file.size,
      fileType,
      totalParts,
    });

    const response = await fetch(getGraphQLUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        query: `
          mutation InitiateMultipartUpload($input: InitiateMultipartUploadInput!) {
            initiateMultipartUpload(input: $input) {
              success
              message
              uploadId
              key
              mongoId
              totalParts
            }
          }
        `,
        variables: {
          input: {
            projectId: this.projectId,
            fileName: this.file.name,
            fileSize: this.file.size,
            fileType,
            mimeType: this.file.type || 'application/octet-stream',
            totalParts,
          },
        },
      }),
    });

    const result = await response.json();

    if (result.errors) {
      throw new Error(result.errors[0].message);
    }

    const data = result.data.initiateMultipartUpload;
    if (!data.success) {
      throw new Error(data.message);
    }

    this.uploadId = data.uploadId;
    this.mongoId = data.mongoId;

    console.log('[ChunkUploader] Upload initiated:', {
      uploadId: this.uploadId,
      mongoId: this.mongoId,
    });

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

      console.log(`[ChunkUploader] Uploading chunk ${chunk.partNumber}:`, {
        start,
        end,
        size: chunkBlob.size,
      });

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

      console.log(`[ChunkUploader] ✅ Chunk ${chunk.partNumber} completed (${this.completedChunks}/${this.chunks.length})`);

      this.saveState();
      this.emitProgress();

      // Upload next chunk
      this.uploadNextChunks();
    } catch (error) {
      console.error(`[ChunkUploader] ❌ Chunk ${chunk.partNumber} failed:`, error);

      this.activeUploads--;

      // Check if upload was not found (stale localStorage)
      if ((error as Error).message === 'UPLOAD_NOT_FOUND') {
        console.log('[ChunkUploader] 🔄 Restarting upload with fresh state...');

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
        console.log(`[ChunkUploader] Retrying chunk ${chunk.partNumber} in ${delay}ms (attempt ${retryCount + 1}/${MAX_RETRIES})`);

        setTimeout(() => {
          this.uploadChunk(chunk, retryCount + 1);
        }, delay);
      } else {
        chunk.status = 'failed';
        chunk.error = (error as Error).message;
        this.emitProgress();
        this.handleError(new Error(`Failed to upload chunk ${chunk.partNumber} after ${MAX_RETRIES} retries`));
      }
    }
  }

  /**
   * Get presigned URL for chunk upload
   */
  private async getPresignedUrl(partNumber: number): Promise<string> {
    const response = await fetch(getGraphQLUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        query: `
          mutation GetPresignedUploadUrl($uploadId: String!, $partNumber: Int!) {
            getPresignedUploadUrl(uploadId: $uploadId, partNumber: $partNumber) {
              success
              message
              url
              partNumber
              expiresIn
            }
          }
        `,
        variables: {
          uploadId: this.uploadId,
          partNumber,
        },
      }),
    });

    const result = await response.json();

    if (result.errors) {
      const errorMsg = result.errors[0].message;

      // Check if upload doesn't exist (stale localStorage)
      if (errorMsg.includes('not found') || errorMsg.includes('NOT_FOUND')) {
        console.warn('[ChunkUploader] Upload not found in backend, clearing stale state');
        this.clearState();
        throw new Error('UPLOAD_NOT_FOUND');
      }

      throw new Error(errorMsg);
    }

    const data = result.data.getPresignedUploadUrl;
    if (!data.success) {
      throw new Error(data.message);
    }

    return data.url;
  }

  /**
   * Mark chunk as completed in backend
   */
  private async completePart(partNumber: number, ETag: string, size: number): Promise<void> {
    const response = await fetch(getGraphQLUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        query: `
          mutation CompletePart($input: CompletePartInput!) {
            completePart(input: $input) {
              success
              message
              partNumber
              completedParts
              totalParts
              progress
            }
          }
        `,
        variables: {
          input: {
            uploadId: this.uploadId,
            partNumber,
            ETag,
            size,
          },
        },
      }),
    });

    const result = await response.json();

    if (result.errors) {
      throw new Error(result.errors[0].message);
    }

    const data = result.data.completePart;
    if (!data.success) {
      throw new Error(data.message);
    }
  }

  /**
   * Finalize multipart upload
   */
  private async finalizeUpload(): Promise<void> {
    console.log('[ChunkUploader] Finalizing upload...');

    try {
      const response = await fetch(getGraphQLUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          query: `
            mutation FinalizeMultipartUpload($uploadId: String!) {
              finalizeMultipartUpload(uploadId: $uploadId) {
                success
                message
                key
                bucket
                url
                fileName
                fileSize
                fileType
                recordingId
              }
            }
          `,
          variables: {
            uploadId: this.uploadId,
          },
        }),
      });

      const result = await response.json();

      if (result.errors) {
        throw new Error(result.errors[0].message);
      }

      const data = result.data.finalizeMultipartUpload;
      if (!data.success) {
        throw new Error(data.message);
      }

      console.log('[ChunkUploader] ✅ Upload finalized:', data);

      this.clearState();

      if (this.onComplete) {
        this.onComplete({
          recordingId: data.recordingId,
          key: data.key,
        });
      }

      this.emitProgress();
    } catch (error) {
      console.error('[ChunkUploader] Failed to finalize upload:', error);
      this.handleError(error as Error);
    }
  }

  /**
   * Abort upload
   */
  private async abortUpload(): Promise<void> {
    if (!this.uploadId) return;

    const response = await fetch(getGraphQLUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        query: `
          mutation AbortMultipartUpload($uploadId: String!) {
            abortMultipartUpload(uploadId: $uploadId) {
              success
              message
            }
          }
        `,
        variables: {
          uploadId: this.uploadId,
        },
      }),
    });

    const result = await response.json();

    if (result.errors) {
      throw new Error(result.errors[0].message);
    }

    console.log('[ChunkUploader] Upload aborted');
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
  private loadState(): any {
    // Try to find saved state for this file
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith('upload_')) {
        const state = JSON.parse(localStorage.getItem(key)!);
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
    console.error('[ChunkUploader] Upload error:', error);
    if (this.onError) {
      this.onError(error);
    }
  }
}
