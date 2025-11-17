import { indexedDBManager, StoredChunk } from '../storage/IndexedDBManager';

const MAX_RETRIES = 3;
const RETRY_DELAY = 5000; // 5 seconds
const MAX_CONCURRENT_UPLOADS = 2;
const MAX_QUEUE_SIZE = 50; // ✅ FIX #9: Prevent memory exhaustion

export interface UploadStats {
  queued: number;
  uploading: number;
  completed: number;
  failed: number;
  uploadSpeed: number; // bytes per second
  totalSize: number;
  uploadedSize: number;
}

export interface ChunkDetail {
  id: string;
  status: 'pending' | 'uploading' | 'completed' | 'failed';
  progress: number; // 0-100
  size: number;
  uploadedSize: number;
  retryCount: number;
  error?: string;
  timestamp: number;
}

type UploadStatusCallback = (stats: UploadStats) => void;
type UploadProgressCallback = (chunkId: string, progress: number) => void;
type RecordingCompleteCallback = (recordingId: string) => void;

export class UploadQueueManager {
  private uploadQueue: string[] = []; // Chunk IDs waiting to upload
  private activeUploads: Map<string, AbortController> = new Map();
  private chunkMetadata: Map<string, any> = new Map(); // Store chunk metadata for upload
  private isPaused: boolean = false;
  private uploadUrl: string = '';
  private currentSessionId: string | null = null; // Track current recording session
  private statusCallbacks: Set<UploadStatusCallback> = new Set();
  private progressCallbacks: Set<UploadProgressCallback> = new Set();
  private recordingCompleteCallbacks: Set<RecordingCompleteCallback> = new Set();
  private stats: UploadStats = {
    queued: 0,
    uploading: 0,
    completed: 0,
    failed: 0,
    uploadSpeed: 0,
    totalSize: 0,
    uploadedSize: 0,
  };
  private uploadStartTimes: Map<string, number> = new Map();
  private uploadSpeeds: number[] = []; // Rolling average window

  /**
   * Initialize upload manager
   */
  async init(uploadUrl: string): Promise<void> {
    this.uploadUrl = uploadUrl;
    console.log('[UploadQueue] Initialized with upload URL:', uploadUrl);

    // Initialize IndexedDB
    await indexedDBManager.init();

    // Don't load pending chunks automatically - wait for startNewSession()
  }

  /**
   * Start a new recording session - reset stats and set current session
   */
  async startNewSession(sessionId: string): Promise<void> {
    console.log('[UploadQueue] Starting new session:', sessionId);

    // Clear previous session data
    this.currentSessionId = sessionId;
    this.uploadQueue = [];
    this.activeUploads.clear();
    this.uploadStartTimes.clear();
    this.uploadSpeeds = [];

    // Reset stats
    this.stats = {
      queued: 0,
      uploading: 0,
      completed: 0,
      failed: 0,
      uploadSpeed: 0,
      totalSize: 0,
      uploadedSize: 0,
    };

    // Clear old pending/failed/uploading chunks from IndexedDB
    // (Keep completed chunks for history)
    try {
      const pendingChunks = await indexedDBManager.getChunksByStatus('pending');
      const failedChunks = await indexedDBManager.getChunksByStatus('failed');
      const uploadingChunks = await indexedDBManager.getChunksByStatus('uploading');

      const oldChunks = [...pendingChunks, ...failedChunks, ...uploadingChunks].filter(
        (chunk: any) => chunk.sessionId !== sessionId
      );

      console.log(`[UploadQueue] Clearing ${oldChunks.length} old chunks from previous sessions`);
      await Promise.all(oldChunks.map((chunk) => indexedDBManager.deleteChunk(chunk.id)));

      // ✅ FIX #7: Load pending chunks from current session (page refresh recovery)
      await this.loadPendingChunks();
      console.log('[UploadQueue] ✅ Loaded pending chunks for session:', sessionId);
    } catch (error) {
      console.error('[UploadQueue] Failed to clear old chunks:', error);
    }

    this.notifyStatusChange();
  }

  /**
   * Load pending chunks from IndexedDB (for session recovery)
   * ⚠️ Only loads chunk IDs, not blobs (to avoid memory exhaustion)
   */
  private async loadPendingChunks(): Promise<void> {
    try {
      const pendingChunks = await indexedDBManager.getChunksByStatus('pending');
      const failedChunks = await indexedDBManager.getChunksByStatus('failed');
      const completedChunks = await indexedDBManager.getChunksByStatus('completed');

      // ✅ OPTIMIZATION: Only load chunk IDs in batches to avoid memory exhaustion
      // Chunks are loaded from IndexedDB on-demand during upload
      const pendingIds = pendingChunks.map((c) => c.id);
      const failedIds = failedChunks.map((c) => c.id);

      // Add to queue in batches to respect MAX_QUEUE_SIZE
      const allIds = [...failedIds, ...pendingIds];
      const batchSize = Math.min(MAX_QUEUE_SIZE, allIds.length);

      this.uploadQueue = allIds.slice(0, batchSize);

      // Calculate stats
      const allChunks = [...pendingChunks, ...failedChunks, ...completedChunks];
      this.stats.queued = allIds.length; // Total pending, not just queued
      this.stats.completed = completedChunks.length;
      this.stats.totalSize = allChunks.reduce((sum, chunk) => sum + chunk.blob.size, 0);
      this.stats.uploadedSize = completedChunks.reduce((sum, chunk) => sum + chunk.blob.size, 0);

      console.log('[UploadQueue] Loaded pending chunks in batches:', {
        pending: pendingChunks.length,
        failed: failedChunks.length,
        completed: completedChunks.length,
        queuedNow: this.uploadQueue.length,
        totalPending: allIds.length,
        totalSize: this.stats.totalSize,
        uploadedSize: this.stats.uploadedSize,
      });

      this.notifyStatusChange();

      // Start processing
      if (!this.isPaused) {
        this.processQueue();
      }
    } catch (error) {
      console.error('[UploadQueue] Failed to load pending chunks:', error);
    }
  }

  /**
   * ✅ NEW: Upload all chunks for a recording (for "after" mode)
   * Loads chunks from IndexedDB in batches to avoid memory exhaustion
   */
  async uploadRecording(recordingId: string): Promise<void> {
    console.log('[UploadQueue] Starting batch upload for recording:', recordingId);

    try {
      // Get all chunks for this recording from IndexedDB
      const allChunks = await indexedDBManager.getRecordingChunks(recordingId);
      const pendingChunks = allChunks.filter(c => c.uploadStatus !== 'completed');

      console.log('[UploadQueue] Found chunks to upload:', {
        total: allChunks.length,
        pending: pendingChunks.length,
        completed: allChunks.length - pendingChunks.length
      });

      // ✅ SOLUTION: Load chunks in batches to respect MAX_QUEUE_SIZE
      const BATCH_SIZE = 25; // Half of MAX_QUEUE_SIZE for safety

      for (let i = 0; i < pendingChunks.length; i += BATCH_SIZE) {
        const batch = pendingChunks.slice(i, i + BATCH_SIZE);

        console.log('[UploadQueue] Loading batch:', {
          batch: Math.floor(i / BATCH_SIZE) + 1,
          total: Math.ceil(pendingChunks.length / BATCH_SIZE),
          chunkIds: batch.map(c => c.id)
        });

        // Add batch to queue (will wait if queue is full)
        for (const chunk of batch) {
          // Queue chunk ID only (blob loaded from IndexedDB during upload)
          if (!this.uploadQueue.includes(chunk.id)) {
            // Wait if queue is full
            if (this.uploadQueue.length >= MAX_QUEUE_SIZE) {
              await this.waitForQueueSpace();
            }

            this.uploadQueue.push(chunk.id);
            this.stats.queued++;
          }
        }

        this.notifyStatusChange();

        // Start processing if not already running
        if (!this.isPaused) {
          this.processQueue();
        }

        // Wait for batch to mostly upload before loading next batch
        // (prevents queue from constantly hitting MAX_QUEUE_SIZE)
        while (this.uploadQueue.length > BATCH_SIZE / 2 && batch.some(c =>
          this.uploadQueue.includes(c.id) || this.activeUploads.has(c.id)
        )) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }

      console.log('[UploadQueue] ✅ All batches queued for recording:', recordingId);
    } catch (error) {
      console.error('[UploadQueue] Failed to upload recording:', error);
      throw error;
    }
  }

  /**
   * Add chunk to upload queue (with blob data)
   * NEW: includes recordingId for grouping chunks into recordings
   */
  async addChunk(chunkId: string, blob: Blob, metadata: {
    participantId: string;
    streamType: string;
    timestamp: number;
    sessionId: string;
    recordingId: string;
    sourceStartOffset?: number;  // When this source started (ms from recording start)
    // Session-based timing (for distributed recording sync)
    sessionStartTime?: number;  // When the session started (absolute timestamp in ms)
    chunkStartTime?: number;  // When this chunk started (absolute timestamp in ms)
    participantJoinTime?: number;  // When this participant joined the session (absolute timestamp in ms)
    sessionOffset?: number;  // Milliseconds from session start to chunk start
    participantOffset?: number;  // Milliseconds from participant join to chunk start
  }): Promise<void> {
    console.log('🔵 [UploadQueue] addChunk called:', chunkId);

    if (this.uploadQueue.includes(chunkId)) {
      console.warn('[UploadQueue] Chunk already in queue:', chunkId);
      return;
    }

    // ✅ FIX #9: Check queue size before adding
    if (this.uploadQueue.length >= MAX_QUEUE_SIZE) {
      console.warn('[UploadQueue] Queue full, waiting for uploads to complete...', {
        queueSize: this.uploadQueue.length,
        maxSize: MAX_QUEUE_SIZE
      });
      await this.waitForQueueSpace();
    }

    // Save to IndexedDB first for persistence (in case of page refresh)
    try {
      console.log('💾 [UploadQueue] Saving chunk to IndexedDB...');
      await indexedDBManager.saveChunk({
        id: chunkId,
        blob,
        timestamp: metadata.timestamp,
        duration: 10000,
        participantId: metadata.participantId,
        streamType: metadata.streamType as any,
        uploaded: false,
      }, metadata.sessionId, metadata.recordingId);  // NEW: Pass recordingId
      console.log('✅ [UploadQueue] Chunk saved to IndexedDB:', {
        chunkId,
        recordingId: metadata.recordingId
      });
    } catch (error) {
      console.error('❌ [UploadQueue] Failed to save chunk to IndexedDB:', error);
      // Continue anyway - we can still upload from memory
    }

    // Store metadata for later use during upload
    this.chunkMetadata.set(chunkId, metadata);

    this.uploadQueue.push(chunkId);
    this.stats.queued++;
    this.stats.totalSize += blob.size;
    this.notifyStatusChange();

    console.log('[UploadQueue] Chunk added to queue:', {
      chunkId,
      size: blob.size,
      totalSize: this.stats.totalSize,
      sessionOffset: metadata.sessionOffset,
      participantOffset: metadata.participantOffset,
    });

    // Start processing if not paused
    if (!this.isPaused) {
      console.log('🚀 [UploadQueue] Starting processQueue...');
      this.processQueue();
    } else {
      console.log('⏸️  [UploadQueue] Queue is paused, not processing');
    }

    console.log('✅ [UploadQueue] addChunk completed for:', chunkId);
  }

  /**
   * Process upload queue
   */
  private async processQueue(): Promise<void> {
    if (this.isPaused) {
      console.log('[UploadQueue] Queue paused, skipping processing');
      return;
    }

    // Check if we can start more uploads
    while (
      this.activeUploads.size < MAX_CONCURRENT_UPLOADS &&
      this.uploadQueue.length > 0
    ) {
      const chunkId = this.uploadQueue.shift();
      if (!chunkId) break;

      this.stats.queued--;
      this.uploadChunk(chunkId);
    }

    this.notifyStatusChange();
  }

  /**
   * Upload a single chunk
   */
  private async uploadChunk(chunkId: string): Promise<void> {
    try {
      console.log('[UploadQueue] Starting upload:', chunkId);

      // Get chunk from IndexedDB (should already be there from addChunk)
      const chunk = await indexedDBManager.getChunk(chunkId);

      if (!chunk) {
        console.error('[UploadQueue] Chunk not found in IndexedDB:', chunkId);

        // List all chunks for debugging
        const allChunks = await Promise.all([
          indexedDBManager.getChunksByStatus('pending'),
          indexedDBManager.getChunksByStatus('uploading'),
          indexedDBManager.getChunksByStatus('completed'),
        ]);
        console.log('[UploadQueue] IndexedDB contents:', {
          pending: allChunks[0].map(c => c.id),
          uploading: allChunks[1].map(c => c.id),
          completed: allChunks[2].map(c => c.id),
        });

        this.stats.failed++;
        this.notifyStatusChange();
        return;
      }

      console.log('[UploadQueue] Chunk retrieved from IndexedDB:', {
        id: chunk.id,
        size: chunk.blob.size,
        status: chunk.uploadStatus,
        retryCount: chunk.retryCount,
      });

      // Check retry limit
      if (chunk.retryCount >= MAX_RETRIES) {
        console.error('[UploadQueue] Max retries reached:', chunkId);
        await indexedDBManager.updateChunkStatus(chunkId, 'failed', 0, 'Max retries reached');
        this.stats.failed++;
        this.notifyStatusChange();
        return;
      }

      // Create abort controller
      const abortController = new AbortController();
      this.activeUploads.set(chunkId, abortController);
      this.stats.uploading++;
      this.uploadStartTimes.set(chunkId, Date.now());
      this.notifyStatusChange();

      // Update status to uploading
      await indexedDBManager.updateChunkStatus(chunkId, 'uploading', 0);

      // Upload chunk
      await this.uploadToStorage(chunkId, chunk, abortController.signal, (progress) => {
        // Update progress
        indexedDBManager.updateChunkStatus(chunkId, 'uploading', progress);
        this.notifyProgress(chunkId, progress);
      });

      // Upload successful
      await indexedDBManager.updateChunkStatus(chunkId, 'completed', 100);
      this.activeUploads.delete(chunkId);
      this.chunkMetadata.delete(chunkId); // Clean up metadata
      this.stats.uploading--;
      this.stats.completed++;
      this.stats.uploadedSize += chunk.blob.size;

      // Calculate upload speed
      const uploadTime = Date.now() - (this.uploadStartTimes.get(chunkId) || Date.now());
      this.uploadStartTimes.delete(chunkId);
      const speed = chunk.blob.size / (uploadTime / 1000); // bytes per second
      this.updateUploadSpeed(speed);

      console.log('[UploadQueue] Upload completed:', {
        chunkId,
        uploadedSize: this.stats.uploadedSize,
        totalSize: this.stats.totalSize,
        progress: Math.round((this.stats.uploadedSize / this.stats.totalSize) * 100),
      });

      // DON'T delete chunk immediately - keep it for stats and potential re-upload
      // Chunks will be cleaned up when user explicitly clears completed uploads

      // Check if all chunks for this recording are completed
      await this.checkRecordingCompletion(chunk);

      this.notifyStatusChange();

      // Process next in queue
      this.processQueue();
    } catch (error) {
      console.error('[UploadQueue] Upload failed:', chunkId, error);

      // Handle failure
      this.activeUploads.delete(chunkId);
      this.stats.uploading--;

      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      // ✅ FIX #8: Get current retry count BEFORE updating status
      const chunkBeforeUpdate = await indexedDBManager.getChunk(chunkId);
      const currentRetryCount = chunkBeforeUpdate?.retryCount || 0;

      // Update status to failed (this will auto-increment retryCount in IndexedDB)
      await indexedDBManager.updateChunkStatus(chunkId, 'failed', 0, errorMessage);

      // ✅ FIX #8: Use the count BEFORE increment to check if we should retry
      if (currentRetryCount < MAX_RETRIES) {
        const newRetryCount = currentRetryCount + 1;

        // ✅ FIX #8: Exponential backoff for retries
        const retryDelay = RETRY_DELAY * Math.pow(2, currentRetryCount);

        console.log('[UploadQueue] Scheduling retry:', {
          chunkId,
          attempt: newRetryCount,
          maxRetries: MAX_RETRIES,
          delayMs: retryDelay
        });

        setTimeout(() => {
          this.uploadQueue.push(chunkId);
          this.stats.queued++;
          this.notifyStatusChange();
          this.processQueue();
        }, retryDelay);
      } else {
        console.error('[UploadQueue] Max retries exceeded, marking as permanently failed:', {
          chunkId,
          retryCount: currentRetryCount,
          maxRetries: MAX_RETRIES
        });
        this.stats.failed++;
      }

      this.notifyStatusChange();

      // Process next in queue
      this.processQueue();
    }
  }

  /**
   * Upload chunk to Cloudflare R2 (via Next.js API route)
   */
  private async uploadToStorage(
    chunkId: string,
    chunk: StoredChunk,
    signal: AbortSignal,
    onProgress: (progress: number) => void
  ): Promise<void> {
    // Get stored metadata
    const metadata = this.chunkMetadata.get(chunkId) || {};

    // Create form data
    const formData = new FormData();
    formData.append('file', chunk.blob, `${chunk.id}.webm`);
    formData.append('chunkId', chunk.id);
    formData.append('participantId', chunk.participantId);
    formData.append('streamType', chunk.streamType);
    formData.append('timestamp', chunk.timestamp.toString());

    // PHASE 2: Pass recordingId, sessionId, and sourceId for Chunk document creation
    formData.append('recordingId', chunk.recordingId || '');
    formData.append('sessionId', chunk.sessionId || '');
    formData.append('sourceId', `${chunk.streamType}-1`);  // Default sourceId
    formData.append('chunkIndex', (chunk as any).chunkIndex?.toString() || '0');
    formData.append('duration', chunk.duration?.toString() || '10000');  // Default 10s
    formData.append('sourceStartOffset', metadata.sourceStartOffset?.toString() || '0'); // Source start offset for sync

    // Session-based timing fields (for distributed recording sync)
    if (metadata.sessionStartTime) {
      formData.append('sessionStartTime', metadata.sessionStartTime.toString());
    }
    if (metadata.chunkStartTime) {
      formData.append('chunkStartTime', metadata.chunkStartTime.toString());
    }
    if (metadata.participantJoinTime) {
      formData.append('participantJoinTime', metadata.participantJoinTime.toString());
    }
    if (metadata.sessionOffset !== undefined) {
      formData.append('sessionOffset', metadata.sessionOffset.toString());
    }
    if (metadata.participantOffset !== undefined) {
      formData.append('participantOffset', metadata.participantOffset.toString());
    }

    // Upload with progress tracking
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();

      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          const progress = (e.loaded / e.total) * 100;
          onProgress(progress);
        }
      });

      xhr.addEventListener('load', () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
        } else {
          reject(new Error(`Upload failed: ${xhr.statusText}`));
        }
      });

      xhr.addEventListener('error', () => {
        reject(new Error('Network error'));
      });

      xhr.addEventListener('abort', () => {
        reject(new Error('Upload aborted'));
      });

      // Handle abort signal
      signal.addEventListener('abort', () => {
        xhr.abort();
      });

      xhr.open('POST', this.uploadUrl);
      xhr.send(formData);
    });
  }

  /**
   * Update rolling average upload speed
   */
  private updateUploadSpeed(speed: number): void {
    this.uploadSpeeds.push(speed);

    // Keep only last 5 speeds for rolling average
    if (this.uploadSpeeds.length > 5) {
      this.uploadSpeeds.shift();
    }

    // Calculate average
    const avgSpeed =
      this.uploadSpeeds.reduce((sum, s) => sum + s, 0) / this.uploadSpeeds.length;
    this.stats.uploadSpeed = avgSpeed;
  }

  /**
   * Pause upload queue
   */
  pause(): void {
    console.log('[UploadQueue] Pausing uploads');
    this.isPaused = true;

    // Abort active uploads
    this.activeUploads.forEach((controller) => {
      controller.abort();
    });
    this.activeUploads.clear();

    this.notifyStatusChange();
  }

  /**
   * Resume upload queue
   */
  resume(): void {
    console.log('[UploadQueue] Resuming uploads');
    this.isPaused = false;
    this.processQueue();
  }

  /**
   * Retry failed uploads
   */
  async retryFailed(): Promise<void> {
    console.log('[UploadQueue] Retrying failed uploads');

    const failedChunks = await indexedDBManager.getChunksByStatus('failed');
    for (const chunk of failedChunks) {
      // Reset retry count
      await indexedDBManager.updateChunkStatus(chunk.id, 'pending', 0);
      this.uploadQueue.push(chunk.id);
      this.stats.queued++;
      this.stats.failed--;
    }

    this.notifyStatusChange();
    this.processQueue();
  }

  /**
   * Clear completed uploads
   */
  async clearCompleted(): Promise<void> {
    console.log('[UploadQueue] Clearing completed uploads');

    const completedChunks = await indexedDBManager.getChunksByStatus('completed');
    for (const chunk of completedChunks) {
      await indexedDBManager.deleteChunk(chunk.id);
    }

    this.stats.completed = 0;
    this.notifyStatusChange();
  }

  /**
   * Get current stats
   */
  getStats(): UploadStats {
    return { ...this.stats };
  }

  /**
   * Get all chunk details (only for current session)
   */
  async getAllChunks(): Promise<ChunkDetail[]> {
    try {
      if (!this.currentSessionId) {
        console.log('[UploadQueue] No current session, returning empty chunks');
        return [];
      }

      const allChunks: ChunkDetail[] = [];

      // Get chunks from IndexedDB for current session only
      const sessionChunks = await indexedDBManager.getSessionChunks(this.currentSessionId);

      // Map to ChunkDetail format
      for (const chunk of sessionChunks) {
        allChunks.push({
          id: chunk.id,
          status: chunk.uploadStatus,
          progress: chunk.uploadProgress || 0,
          size: chunk.blob.size,
          uploadedSize: Math.floor((chunk.blob.size * (chunk.uploadProgress || 0)) / 100),
          retryCount: chunk.retryCount || 0,
          error: chunk.uploadError,
          timestamp: chunk.timestamp,
        });
      }

      // Sort by status priority: uploading > pending > failed > completed
      const statusPriority = { uploading: 0, pending: 1, failed: 2, completed: 3 };
      allChunks.sort((a, b) => {
        const priorityDiff = statusPriority[a.status] - statusPriority[b.status];
        if (priorityDiff !== 0) return priorityDiff;
        return b.timestamp - a.timestamp; // Newest first within same status
      });

      return allChunks;
    } catch (error) {
      console.error('[UploadQueue] Failed to get all chunks:', error);
      return [];
    }
  }

  /**
   * Check if all chunks for a recording are completed and notify
   */
  private async checkRecordingCompletion(completedChunk: StoredChunk): Promise<void> {
    try {
      const recordingId = completedChunk.recordingId;
      if (!recordingId) {
        console.warn('[UploadQueue] Chunk has no recordingId, skipping completion check');
        return;
      }

      // Get all chunks for this recording
      const recordingChunks = await indexedDBManager.getRecordingChunks(recordingId);

      // Check if all chunks are completed
      const allCompleted = recordingChunks.every(chunk => chunk.uploadStatus === 'completed');
      const hasChunks = recordingChunks.length > 0;

      if (hasChunks && allCompleted) {
        console.log('[UploadQueue] ✅ All chunks completed for recording:', recordingId, {
          totalChunks: recordingChunks.length
        });

        // Notify that this recording is fully uploaded
        this.notifyRecordingComplete(recordingId);
      } else {
        console.log('[UploadQueue] Recording upload in progress:', recordingId, {
          completed: recordingChunks.filter(c => c.uploadStatus === 'completed').length,
          total: recordingChunks.length
        });
      }
    } catch (error) {
      console.error('[UploadQueue] Failed to check recording completion:', error);
    }
  }

  /**
   * Subscribe to status changes
   */
  onStatusChange(callback: UploadStatusCallback): () => void {
    this.statusCallbacks.add(callback);
    return () => this.statusCallbacks.delete(callback);
  }

  /**
   * Subscribe to progress updates
   */
  onProgress(callback: UploadProgressCallback): () => void {
    this.progressCallbacks.add(callback);
    return () => this.progressCallbacks.delete(callback);
  }

  /**
   * Subscribe to recording completion events
   */
  onRecordingComplete(callback: RecordingCompleteCallback): () => void {
    this.recordingCompleteCallbacks.add(callback);
    return () => this.recordingCompleteCallbacks.delete(callback);
  }

  /**
   * Notify status change
   */
  private notifyStatusChange(): void {
    this.statusCallbacks.forEach((callback) => {
      callback(this.getStats());
    });
  }

  /**
   * Notify recording completion
   */
  private notifyRecordingComplete(recordingId: string): void {
    console.log('[UploadQueue] Notifying recording complete:', recordingId);
    this.recordingCompleteCallbacks.forEach((callback) => {
      callback(recordingId);
    });
  }

  /**
   * Notify progress
   */
  private notifyProgress(chunkId: string, progress: number): void {
    this.progressCallbacks.forEach((callback) => {
      callback(chunkId, progress);
    });
  }

  /**
   * Wait for queue to have space available
   * ✅ FIX #9: Prevent memory exhaustion by waiting for queue to drain
   */
  private async waitForQueueSpace(): Promise<void> {
    while (this.uploadQueue.length >= MAX_QUEUE_SIZE) {
      console.log('[UploadQueue] Waiting for queue space...', {
        current: this.uploadQueue.length,
        max: MAX_QUEUE_SIZE
      });
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    console.log('[UploadQueue] Queue space available');
  }

  /**
   * Wait for all pending uploads to complete
   * Returns a promise that resolves when queue is empty and no active uploads
   */
  async waitForPendingUploads(timeout = 30000): Promise<void> {
    console.log('[UploadQueue] Waiting for pending uploads to complete...');

    const startTime = Date.now();

    while (this.uploadQueue.length > 0 || this.activeUploads.size > 0) {
      // Check timeout
      if (Date.now() - startTime > timeout) {
        console.warn('[UploadQueue] Timeout waiting for uploads. Remaining:', {
          queued: this.uploadQueue.length,
          active: this.activeUploads.size
        });
        throw new Error('Timeout waiting for uploads to complete');
      }

      // Wait a bit before checking again
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    console.log('[UploadQueue] All uploads complete!');
  }

  /**
   * Wait for all chunks of a specific recording to be uploaded
   * Returns a promise that resolves when all expected chunks are completed
   *
   * This is the PROPER way to handle finalization:
   * - Don't finalize until uploads are complete
   * - No backend retries needed
   * - Works for both "during" and "after" upload modes
   */
  async waitForRecordingUploads(recordingId: string, expectedChunkCount: number, timeout = 180000): Promise<void> {
    console.log('[UploadQueue] Waiting for recording uploads to complete:', {
      recordingId,
      expectedChunkCount,
      timeoutSeconds: timeout / 1000
    });

    return new Promise(async (resolve, reject) => {
      let timeoutId: NodeJS.Timeout | null = null;
      let unsubscribe: (() => void) | null = null;

      // Cleanup function
      const cleanup = () => {
        if (timeoutId) clearTimeout(timeoutId);
        if (unsubscribe) unsubscribe();
      };

      // Set up timeout
      timeoutId = setTimeout(async () => {
        cleanup();

        // Get current state for debugging
        const recordingChunks = await indexedDBManager.getRecordingChunks(recordingId);
        const completedCount = recordingChunks.filter(c => c.uploadStatus === 'completed').length;

        console.warn('[UploadQueue] ⏱️ Timeout waiting for recording uploads:', {
          recordingId,
          completed: completedCount,
          expected: expectedChunkCount,
          timeoutSeconds: timeout / 1000
        });

        reject(new Error(`Timeout waiting for recording ${recordingId} uploads (${completedCount}/${expectedChunkCount} chunks completed)`));
      }, timeout);

      // Check if already completed
      const checkInitialCompletion = async () => {
        try {
          const recordingChunks = await indexedDBManager.getRecordingChunks(recordingId);
          const completedChunks = recordingChunks.filter(c => c.uploadStatus === 'completed');

          console.log('[UploadQueue] Initial recording upload state:', {
            recordingId,
            completed: completedChunks.length,
            expected: expectedChunkCount,
            statuses: {
              pending: recordingChunks.filter(c => c.uploadStatus === 'pending').length,
              uploading: recordingChunks.filter(c => c.uploadStatus === 'uploading').length,
              completed: completedChunks.length,
              failed: recordingChunks.filter(c => c.uploadStatus === 'failed').length,
            }
          });

          // Check if we have all expected chunks completed
          if (completedChunks.length >= expectedChunkCount) {
            cleanup();
            console.log('[UploadQueue] ✅ Recording already fully uploaded:', recordingId);
            resolve();
            return true;
          }

          return false;
        } catch (error) {
          cleanup();
          console.error('[UploadQueue] Error checking initial completion:', error);
          reject(error);
          return true;
        }
      };

      // Subscribe to recording completion events
      unsubscribe = this.onRecordingComplete((completedRecordingId) => {
        if (completedRecordingId === recordingId) {
          cleanup();
          console.log('[UploadQueue] ✅ Recording upload completed via callback:', recordingId);
          resolve();
        }
      });

      // Check initial state
      const alreadyComplete = await checkInitialCompletion();
      if (alreadyComplete) {
        // Already resolved or rejected in checkInitialCompletion
        return;
      }

      // Otherwise, wait for the callback (promise will resolve when callback fires)
      console.log('[UploadQueue] ⏳ Waiting for upload completion callback for recording:', recordingId);
    });
  }

  /**
   * Clean up
   */
  destroy(): void {
    console.log('[UploadQueue] Destroying upload manager');
    this.pause();
    this.statusCallbacks.clear();
    this.progressCallbacks.clear();
  }
}

// Singleton instance
export const uploadQueueManager = new UploadQueueManager();
