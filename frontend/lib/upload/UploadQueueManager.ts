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

// ✅ NEW: Recording upload state tracking
interface RecordingUploadState {
  recordingId: string;
  expectedChunkCount: number | null; // null until recording stops
  isStopped: boolean; // true when recording has stopped (no more chunks coming)
}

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
  private recordingStates: Map<string, RecordingUploadState> = new Map(); // ✅ Track recording upload state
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

    // Clear old pending/failed/uploading chunks from PREVIOUS sessions only
    // (Keep chunks from current session for page refresh recovery)
    try {
      const pendingChunks = await indexedDBManager.getChunksByStatus('pending');
      const failedChunks = await indexedDBManager.getChunksByStatus('failed');
      const uploadingChunks = await indexedDBManager.getChunksByStatus('uploading');

      // ✅ FIX: Only delete chunks from OTHER sessions, not current session
      const oldChunks = [...pendingChunks, ...failedChunks, ...uploadingChunks].filter(
        (chunk: any) => chunk.sessionId !== sessionId
      );

      console.log(`[UploadQueue] Clearing ${oldChunks.length} old chunks from previous sessions (keeping ${pendingChunks.length + failedChunks.length + uploadingChunks.length - oldChunks.length} chunks from current session)`);
      await Promise.all(oldChunks.map((chunk) => indexedDBManager.deleteChunk(chunk.id)));

      // ✅ FIX: Load pending chunks from current session (page refresh recovery)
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
   * ✅ Only loads chunks from the current session
   */
  private async loadPendingChunks(): Promise<void> {
    try {
      const pendingChunks = await indexedDBManager.getChunksByStatus('pending');
      const failedChunks = await indexedDBManager.getChunksByStatus('failed');
      const completedChunks = await indexedDBManager.getChunksByStatus('completed');

      // ✅ FIX: Filter to only include chunks from current session
      const currentSessionPending = pendingChunks.filter((c) => c.sessionId === this.currentSessionId);
      const currentSessionFailed = failedChunks.filter((c) => c.sessionId === this.currentSessionId);
      const currentSessionCompleted = completedChunks.filter((c) => c.sessionId === this.currentSessionId);

      // ✅ OPTIMIZATION: Only load chunk IDs in batches to avoid memory exhaustion
      // Chunks are loaded from IndexedDB on-demand during upload
      const pendingIds = currentSessionPending.map((c) => c.id);
      const failedIds = currentSessionFailed.map((c) => c.id);

      // Add to queue in batches to respect MAX_QUEUE_SIZE
      const allIds = [...failedIds, ...pendingIds];
      const batchSize = Math.min(MAX_QUEUE_SIZE, allIds.length);

      this.uploadQueue = allIds.slice(0, batchSize);

      // Calculate stats
      const allChunks = [...currentSessionPending, ...currentSessionFailed, ...currentSessionCompleted];
      this.stats.queued = allIds.length; // Total pending, not just queued
      this.stats.completed = currentSessionCompleted.length;
      this.stats.totalSize = allChunks.reduce((sum, chunk) => sum + chunk.blob.size, 0);
      this.stats.uploadedSize = currentSessionCompleted.reduce((sum, chunk) => sum + chunk.blob.size, 0);

      console.log('[UploadQueue] Loaded pending chunks for current session:', {
        sessionId: this.currentSessionId,
        pending: currentSessionPending.length,
        failed: currentSessionFailed.length,
        completed: currentSessionCompleted.length,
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

    // ✅ FIX: Extract chunkIndex from chunkId
    // chunkId format: participantId_streamType_INDEX_timestamp
    // Example: 68f3d45dab478f5aeae8e2c6_camera_1_1763432009229
    const chunkIndexFromId = parseInt(chunkId.split('_')[2]) || 0;
    console.log('🔍 [UploadQueue] Extracted chunkIndex from ID:', {
      chunkId,
      extractedIndex: chunkIndexFromId
    });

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
        chunkIndex: chunkIndexFromId,  // ✅ FIX: Include chunkIndex!
        sourceStartOffset: metadata.sourceStartOffset,  // ✅ Also include for completeness
      }, metadata.sessionId, metadata.recordingId);  // NEW: Pass recordingId
      console.log('✅ [UploadQueue] Chunk saved to IndexedDB:', {
        chunkId,
        chunkIndex: chunkIndexFromId,
        recordingId: metadata.recordingId
      });
    } catch (error) {
      console.error('❌ [UploadQueue] Failed to save chunk to IndexedDB:', error);
      // Continue anyway - we can still upload from memory
    }

    // Store metadata for later use during upload
    this.chunkMetadata.set(chunkId, metadata);

    // ✅ NEW: Initialize recording state if first chunk for this recording
    if (metadata.recordingId && !this.recordingStates.has(metadata.recordingId)) {
      this.recordingStates.set(metadata.recordingId, {
        recordingId: metadata.recordingId,
        expectedChunkCount: null,
        isStopped: false,
      });
      console.log('[UploadQueue] Initialized recording state:', metadata.recordingId);
    }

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
   * ✅ AUDIO-FIRST PRIORITY: Audio chunks upload before video for faster transcription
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
      // ✅ AUDIO-FIRST: Sort queue by priority before selecting next chunk
      // Priority: audio (3) > camera (2) > screen (1)
      const chunkId = this.selectNextChunkByPriority();
      if (!chunkId) break;

      this.stats.queued--;
      this.uploadChunk(chunkId);
    }

    this.notifyStatusChange();
  }

  /**
   * ✅ NEW: Select next chunk based on priority (audio-first strategy)
   * Riverside.fm uploads audio first for faster transcription
   */
  private selectNextChunkByPriority(): string | undefined {
    if (this.uploadQueue.length === 0) {
      return undefined;
    }

    // Get stream type for each chunk
    const chunksWithPriority = this.uploadQueue.map(chunkId => {
      const metadata = this.chunkMetadata.get(chunkId);
      const streamType = metadata?.streamType || 'unknown';

      // Priority: audio (highest) > camera > screen (lowest)
      let priority = 0;
      if (streamType === 'audio') priority = 3;
      else if (streamType === 'camera') priority = 2;
      else if (streamType === 'screen') priority = 1;

      return { chunkId, priority, streamType };
    });

    // Sort by priority (highest first)
    chunksWithPriority.sort((a, b) => b.priority - a.priority);

    // Select highest priority chunk
    const selected = chunksWithPriority[0];

    if (selected.priority === 3) {
      console.log('[UploadQueue] 🎵 Selected audio chunk (priority upload):', selected.chunkId);
    }

    // Remove from queue
    const index = this.uploadQueue.indexOf(selected.chunkId);
    if (index > -1) {
      this.uploadQueue.splice(index, 1);
    }

    return selected.chunkId;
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

    // ✅ FIX: Use chunk.chunkIndex directly (it's a stored field, not optional)
    const chunkIndexValue = chunk.chunkIndex !== undefined ? chunk.chunkIndex : 0;
    console.log('[UploadQueue] Chunk index for', chunk.id, ':', chunkIndexValue, 'from chunk:', chunk.chunkIndex);
    formData.append('chunkIndex', chunkIndexValue.toString());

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

      // ✅ CRITICAL: Enable credentials (cookies) for cross-origin requests
      // This is required for the backend's protect middleware to work
      xhr.withCredentials = true;

      // ✅ CRITICAL: Also send Authorization header from localStorage (like Apollo Client)
      // This ensures auth works even if cookies are blocked by sameSite policy
      // (e.g., old cookies with sameSite: 'lax' on cross-origin POST requests)
      if (typeof window !== 'undefined') {
        const token = localStorage.getItem('token');
        if (token) {
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        }
      }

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
   * ✅ UPDATED: Only complete if recording is stopped AND all expected chunks uploaded
   */
  private async checkRecordingCompletion(completedChunk: StoredChunk): Promise<void> {
    try {
      const recordingId = completedChunk.recordingId;
      if (!recordingId) {
        console.warn('[UploadQueue] Chunk has no recordingId, skipping completion check');
        return;
      }

      // ✅ CRITICAL: Check if recording is stopped
      const recordingState = this.recordingStates.get(recordingId);
      if (!recordingState) {
        console.log('[UploadQueue] No recording state found, skipping completion check:', recordingId);
        return;
      }

      if (!recordingState.isStopped) {
        console.log('[UploadQueue] ⏸️ Recording not stopped yet, cannot determine completion:', recordingId);
        return;
      }

      // ✅ CRITICAL: Need expected chunk count
      const expectedCount = recordingState.expectedChunkCount;
      if (expectedCount === null) {
        console.log('[UploadQueue] ⚠️ Expected chunk count not set for recording:', recordingId);
        return;
      }

      // Get all chunks for this recording
      const recordingChunks = await indexedDBManager.getRecordingChunks(recordingId);
      const completedChunks = recordingChunks.filter(c => c.uploadStatus === 'completed');

      console.log('[UploadQueue] 📊 Completion check:', {
        recordingId,
        completedCount: completedChunks.length,
        expectedCount,
        percentage: ((completedChunks.length / expectedCount) * 100).toFixed(2) + '%'
      });

      // ✅ CRITICAL: Only complete when ALL expected chunks are uploaded
      if (completedChunks.length >= expectedCount) {
        console.log('[UploadQueue] ✅ All chunks uploaded!', {
          recordingId,
          totalChunks: expectedCount
        });

        // Notify that this recording is fully uploaded
        this.notifyRecordingComplete(recordingId);
      } else {
        console.log('[UploadQueue] ⏳ Still uploading...', {
          recordingId,
          remaining: expectedCount - completedChunks.length
        });
      }
    } catch (error) {
      console.error('[UploadQueue] Failed to check recording completion:', error);
    }
  }

  /**
   * ✅ NEW: Mark recording as stopped (no more chunks will arrive)
   * CRITICAL: Must be called when recording stops with accurate chunk count
   * This prevents premature upload completion notifications
   */
  markRecordingStopped(recordingId: string, expectedChunkCount: number): void {
    const recordingState = this.recordingStates.get(recordingId);

    if (!recordingState) {
      console.warn('[UploadQueue] Recording state not found, creating new state:', recordingId);
      this.recordingStates.set(recordingId, {
        recordingId,
        expectedChunkCount,
        isStopped: true,
      });
      return;
    }

    console.log('[UploadQueue] 🛑 Recording stopped:', {
      recordingId,
      expectedChunkCount,
      previousExpectedCount: recordingState.expectedChunkCount,
      wasStopped: recordingState.isStopped
    });

    // Mark as stopped
    recordingState.isStopped = true;
    recordingState.expectedChunkCount = expectedChunkCount;

    // Check if already complete (all chunks might already be uploaded)
    indexedDBManager.getRecordingChunks(recordingId).then(chunks => {
      const completedCount = chunks.filter(c => c.uploadStatus === 'completed').length;
      console.log('[UploadQueue] Current upload status:', {
        recordingId,
        completedCount,
        expectedCount: expectedChunkCount,
        percentage: ((completedCount / expectedChunkCount) * 100).toFixed(2) + '%'
      });

      // Trigger completion check if all chunks are already uploaded
      if (completedCount >= expectedChunkCount && chunks.length > 0) {
        this.checkRecordingCompletion(chunks[0]);
      }
    }).catch(error => {
      console.error('[UploadQueue] Failed to check current upload status:', error);
    });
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
   * ✅ FIX: No hardcoded timeout - waits indefinitely with progress updates (Riverside.fm pattern)
   * - Shows warning after 5 minutes if upload taking longer than expected
   * - Allows optional manual abort via callback
   * - No backend retries needed
   * - Works for both "during" and "after" upload modes
   */
  async waitForRecordingUploads(
    recordingId: string,
    expectedChunkCount: number
  ): Promise<{ success: boolean; uploadedCount: number }> {
    console.log('[UploadQueue] Waiting for recording uploads to complete:', {
      recordingId,
      expectedChunkCount
    });

    return new Promise(async (resolve, reject) => {
      let progressInterval: NodeJS.Timeout | null = null;
      let warningTimeout: NodeJS.Timeout | null = null;
      let unsubscribe: (() => void) | null = null;

      // Cleanup function
      const cleanup = () => {
        if (progressInterval) clearInterval(progressInterval);
        if (warningTimeout) clearTimeout(warningTimeout);
        if (unsubscribe) unsubscribe();
      };

      // ✅ NEW: Progress check every 2 seconds (no timeout)
      progressInterval = setInterval(async () => {
        try {
          const recordingChunks = await indexedDBManager.getRecordingChunks(recordingId);
          const completedChunks = recordingChunks.filter(c => c.uploadStatus === 'completed');
          const failedChunks = recordingChunks.filter(c => c.uploadStatus === 'failed');

          console.log('[UploadQueue] Upload progress:', {
            recordingId,
            completed: completedChunks.length,
            expected: expectedChunkCount,
            failed: failedChunks.length,
            percentage: ((completedChunks.length / expectedChunkCount) * 100).toFixed(1) + '%'
          });

          // ✅ Success: All chunks uploaded
          if (completedChunks.length >= expectedChunkCount) {
            cleanup();
            console.log('[UploadQueue] ✅ All chunks uploaded successfully!');
            resolve({ success: true, uploadedCount: completedChunks.length });
          }

          // ⚠️ Warning: Chunks failed after all retries
          if (failedChunks.length > 0) {
            console.warn(`[UploadQueue] ⚠️ ${failedChunks.length} chunks failed upload - check connection`);
            // Continue waiting - user might retry manually
          }
        } catch (error) {
          console.error('[UploadQueue] Error checking upload progress:', error);
        }
      }, 2000); // Check every 2 seconds

      // ✅ NEW: Warning timeout after 5 minutes (not a hard timeout, just a warning)
      warningTimeout = setTimeout(async () => {
        console.warn('[UploadQueue] ⚠️ Upload taking longer than expected (>5 minutes) - slow connection detected');

        // Get current state for warning
        try {
          const recordingChunks = await indexedDBManager.getRecordingChunks(recordingId);
          const completedCount = recordingChunks.filter(c => c.uploadStatus === 'completed').length;

          console.warn('[UploadQueue] Current upload state:', {
            completed: completedCount,
            expected: expectedChunkCount,
            remaining: expectedChunkCount - completedCount,
            timeElapsed: '5 minutes'
          });
        } catch (error) {
          console.error('[UploadQueue] Error getting upload state for warning:', error);
        }

        // Don't abort - just warn and continue waiting
        // User can manually abort via UI if needed
      }, 300000); // 5 minutes

      // ✅ Check if already completed (before setting up intervals)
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
            resolve({ success: true, uploadedCount: completedChunks.length });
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

      // ✅ Subscribe to recording completion events (as backup to progress interval)
      unsubscribe = this.onRecordingComplete((completedRecordingId) => {
        if (completedRecordingId === recordingId) {
          cleanup();
          console.log('[UploadQueue] ✅ Recording upload completed via callback:', recordingId);
          resolve({ success: true, uploadedCount: expectedChunkCount });
        }
      });

      // Check initial state
      const alreadyComplete = await checkInitialCompletion();
      if (alreadyComplete) {
        // Already resolved or rejected in checkInitialCompletion
        return;
      }

      // Otherwise, wait for progress interval to detect completion (promise will resolve when all chunks uploaded)
      console.log('[UploadQueue] ⏳ Waiting for upload completion for recording:', recordingId);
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
