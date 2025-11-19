import { RecordingChunk, Recording } from '@/contexts/RecordingContext';

const DB_NAME = 'OpusRecordingDB';
const DB_VERSION = 2; // Incremented for schema change
const CHUNKS_STORE = 'chunks';
const RECORDINGS_STORE = 'recordings';
const SESSIONS_STORE = 'sessions';

export interface StoredChunk extends RecordingChunk {
  recordingId: string; // NEW: Link to recording
  sessionId: string; // NEW: Link to session
  uploadStatus: 'pending' | 'uploading' | 'completed' | 'failed';
  uploadProgress: number;
  uploadError?: string;
  retryCount: number;
}

export interface StoredRecording extends Recording {
  // Recording already has all needed fields
}

export interface StoredSession {
  id: string;
  title: string;
  startTime: number;
  endTime?: number;
  recordingIds: string[]; // NEW: Track recordings in session
  totalSize: number;
  chunkCount: number;
  uploadedCount: number;
  status: 'active' | 'ended' | 'uploading' | 'completed';
  projectId?: string; // NEW: Associated project
}

export class IndexedDBManager {
  private db: IDBDatabase | null = null;
  private dbPromise: Promise<IDBDatabase> | null = null;

  /**
   * Delete old database (for version upgrade from v1 to v2)
   */
  async deleteOldDatabase(): Promise<void> {
    return new Promise((resolve, reject) => {
      console.log('[IndexedDB] Deleting old database for upgrade...');
      const deleteRequest = indexedDB.deleteDatabase(DB_NAME);

      deleteRequest.onsuccess = () => {
        console.log('[IndexedDB] Old database deleted successfully');
        this.db = null;
        this.dbPromise = null;
        resolve();
      };

      deleteRequest.onerror = () => {
        console.error('[IndexedDB] Failed to delete old database:', deleteRequest.error);
        reject(deleteRequest.error);
      };
    });
  }

  /**
   * Initialize database
   */
  async init(): Promise<void> {
    if (this.db) {
      return; // Already initialized
    }

    if (this.dbPromise) {
      await this.dbPromise; // Wait for existing initialization
      return;
    }

    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        console.error('[IndexedDB] Failed to open database:', request.error);
        reject(request.error);
      };

      request.onsuccess = () => {
        this.db = request.result;
        console.log('[IndexedDB] Database opened successfully');
        resolve(this.db);
      };

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        const oldVersion = event.oldVersion;
        console.log('[IndexedDB] Upgrading database from version', oldVersion, 'to', DB_VERSION);

        // Create chunks store
        if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
          const chunksStore = db.createObjectStore(CHUNKS_STORE, { keyPath: 'id' });
          chunksStore.createIndex('sessionId', 'sessionId', { unique: false });
          chunksStore.createIndex('recordingId', 'recordingId', { unique: false });
          chunksStore.createIndex('uploadStatus', 'uploadStatus', { unique: false });
          chunksStore.createIndex('timestamp', 'timestamp', { unique: false });
          console.log('[IndexedDB] Created chunks store');
        } else if (oldVersion < 2) {
          // Add recordingId index to existing chunks store
          const transaction = (event.target as IDBOpenDBRequest).transaction;
          const chunksStore = transaction?.objectStore(CHUNKS_STORE);
          if (chunksStore && !chunksStore.indexNames.contains('recordingId')) {
            chunksStore.createIndex('recordingId', 'recordingId', { unique: false });
            console.log('[IndexedDB] Added recordingId index to chunks store');
          }
        }

        // Create recordings store
        if (!db.objectStoreNames.contains(RECORDINGS_STORE)) {
          const recordingsStore = db.createObjectStore(RECORDINGS_STORE, { keyPath: 'id' });
          recordingsStore.createIndex('sessionId', 'sessionId', { unique: false });
          recordingsStore.createIndex('projectId', 'projectId', { unique: false });
          recordingsStore.createIndex('status', 'status', { unique: false });
          recordingsStore.createIndex('startTime', 'startTime', { unique: false });
          console.log('[IndexedDB] Created recordings store');
        }

        // Create sessions store
        if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
          db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
          console.log('[IndexedDB] Created sessions store');
        }
      };
    });

    await this.dbPromise;
  }

  /**
   * Ensure database is initialized
   */
  private async ensureDB(): Promise<IDBDatabase> {
    if (!this.db) {
      await this.init();
    }
    if (!this.db) {
      throw new Error('Database not initialized');
    }
    return this.db;
  }

  /**
   * Save chunk to IndexedDB
   */
  async saveChunk(chunk: RecordingChunk, sessionId: string, recordingId: string): Promise<void> {
    const db = await this.ensureDB();

    const storedChunk: StoredChunk = {
      ...chunk,
      sessionId,
      recordingId,
      uploadStatus: 'pending',
      uploadProgress: 0,
      retryCount: 0,
    };

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([CHUNKS_STORE], 'readwrite');
      const store = transaction.objectStore(CHUNKS_STORE);
      const request = store.put(storedChunk);

      request.onsuccess = () => {
        console.log('[IndexedDB] Chunk saved:', chunk.id, 'for recording:', recordingId);
        resolve();
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to save chunk:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get chunk by ID
   */
  async getChunk(chunkId: string): Promise<StoredChunk | null> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([CHUNKS_STORE], 'readonly');
      const store = transaction.objectStore(CHUNKS_STORE);
      const request = store.get(chunkId);

      request.onsuccess = () => {
        resolve(request.result || null);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get chunk:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get all chunks for a session
   */
  async getSessionChunks(sessionId: string): Promise<StoredChunk[]> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([CHUNKS_STORE], 'readonly');
      const store = transaction.objectStore(CHUNKS_STORE);
      const index = store.index('sessionId');
      const request = index.getAll(sessionId);

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get session chunks:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get chunks by upload status
   */
  async getChunksByStatus(status: StoredChunk['uploadStatus']): Promise<StoredChunk[]> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([CHUNKS_STORE], 'readonly');
      const store = transaction.objectStore(CHUNKS_STORE);
      const index = store.index('uploadStatus');
      const request = index.getAll(status);

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get chunks by status:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Update chunk upload status
   */
  async updateChunkStatus(
    chunkId: string,
    status: StoredChunk['uploadStatus'],
    progress: number = 0,
    error?: string
  ): Promise<void> {
    const db = await this.ensureDB();

    const chunk = await this.getChunk(chunkId);
    if (!chunk) {
      throw new Error(`Chunk not found: ${chunkId}`);
    }

    const updatedChunk: StoredChunk = {
      ...chunk,
      uploadStatus: status,
      uploadProgress: progress,
      uploadError: error,
      retryCount: status === 'failed' ? chunk.retryCount + 1 : chunk.retryCount,
    };

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([CHUNKS_STORE], 'readwrite');
      const store = transaction.objectStore(CHUNKS_STORE);
      const request = store.put(updatedChunk);

      request.onsuccess = () => {
        console.log('[IndexedDB] Chunk status updated:', { chunkId, status, progress });
        resolve();
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to update chunk status:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Delete chunk
   */
  async deleteChunk(chunkId: string): Promise<void> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([CHUNKS_STORE], 'readwrite');
      const store = transaction.objectStore(CHUNKS_STORE);
      const request = store.delete(chunkId);

      request.onsuccess = () => {
        console.log('[IndexedDB] Chunk deleted:', chunkId);
        resolve();
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to delete chunk:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Delete all chunks for a session
   */
  async deleteSessionChunks(sessionId: string): Promise<void> {
    const chunks = await this.getSessionChunks(sessionId);
    const deletePromises = chunks.map((chunk) => this.deleteChunk(chunk.id));
    await Promise.all(deletePromises);
    console.log('[IndexedDB] Deleted all chunks for session:', sessionId);
  }

  /**
   * Get chunks by recording ID
   */
  async getRecordingChunks(recordingId: string): Promise<StoredChunk[]> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([CHUNKS_STORE], 'readonly');
      const store = transaction.objectStore(CHUNKS_STORE);
      const index = store.index('recordingId');
      const request = index.getAll(recordingId);

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get recording chunks:', request.error);
        reject(request.error);
      };
    });
  }

  // ============================================================================
  // RECORDING METHODS
  // ============================================================================

  /**
   * Save recording to IndexedDB
   */
  async saveRecording(recording: StoredRecording): Promise<void> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([RECORDINGS_STORE], 'readwrite');
      const store = transaction.objectStore(RECORDINGS_STORE);
      const request = store.put(recording);

      request.onsuccess = () => {
        console.log('[IndexedDB] Recording saved:', recording.id);
        resolve();
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to save recording:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get recording by ID
   */
  async getRecording(recordingId: string): Promise<StoredRecording | null> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([RECORDINGS_STORE], 'readonly');
      const store = transaction.objectStore(RECORDINGS_STORE);
      const request = store.get(recordingId);

      request.onsuccess = () => {
        resolve(request.result || null);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get recording:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get all recordings for a session
   */
  async getSessionRecordings(sessionId: string): Promise<StoredRecording[]> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([RECORDINGS_STORE], 'readonly');
      const store = transaction.objectStore(RECORDINGS_STORE);
      const index = store.index('sessionId');
      const request = index.getAll(sessionId);

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get session recordings:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get recordings by status
   */
  async getRecordingsByStatus(status: Recording['status']): Promise<StoredRecording[]> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([RECORDINGS_STORE], 'readonly');
      const store = transaction.objectStore(RECORDINGS_STORE);
      const index = store.index('status');
      const request = index.getAll(status);

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get recordings by status:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get all recordings
   */
  async getAllRecordings(): Promise<StoredRecording[]> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([RECORDINGS_STORE], 'readonly');
      const store = transaction.objectStore(RECORDINGS_STORE);
      const request = store.getAll();

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get all recordings:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Update recording
   */
  async updateRecording(recording: StoredRecording): Promise<void> {
    await this.saveRecording(recording);
  }

  /**
   * Delete recording (and its chunks)
   */
  async deleteRecording(recordingId: string): Promise<void> {
    const db = await this.ensureDB();

    // Delete all chunks for this recording
    const chunks = await this.getRecordingChunks(recordingId);
    await Promise.all(chunks.map((chunk) => this.deleteChunk(chunk.id)));

    // Delete the recording
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([RECORDINGS_STORE], 'readwrite');
      const store = transaction.objectStore(RECORDINGS_STORE);
      const request = store.delete(recordingId);

      request.onsuccess = () => {
        console.log('[IndexedDB] Recording deleted:', recordingId);
        resolve();
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to delete recording:', request.error);
        reject(request.error);
      };
    });
  }

  // ============================================================================
  // SESSION METHODS
  // ============================================================================

  /**
   * Save session
   */
  async saveSession(session: StoredSession): Promise<void> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([SESSIONS_STORE], 'readwrite');
      const store = transaction.objectStore(SESSIONS_STORE);
      const request = store.put(session);

      request.onsuccess = () => {
        console.log('[IndexedDB] Session saved:', session.id);
        resolve();
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to save session:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get session
   */
  async getSession(sessionId: string): Promise<StoredSession | null> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([SESSIONS_STORE], 'readonly');
      const store = transaction.objectStore(SESSIONS_STORE);
      const request = store.get(sessionId);

      request.onsuccess = () => {
        resolve(request.result || null);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get session:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get all sessions
   */
  async getAllSessions(): Promise<StoredSession[]> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([SESSIONS_STORE], 'readonly');
      const store = transaction.objectStore(SESSIONS_STORE);
      const request = store.getAll();

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        console.error('[IndexedDB] Failed to get all sessions:', request.error);
        reject(request.error);
      };
    });
  }

  /**
   * Get storage usage estimate
   */
  async getStorageEstimate(): Promise<{ usage: number; quota: number }> {
    if ('storage' in navigator && 'estimate' in navigator.storage) {
      const estimate = await navigator.storage.estimate();
      return {
        usage: estimate.usage || 0,
        quota: estimate.quota || 0,
      };
    }
    return { usage: 0, quota: 0 };
  }

  /**
   * Clear all data
   */
  async clearAll(): Promise<void> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([CHUNKS_STORE, RECORDINGS_STORE, SESSIONS_STORE], 'readwrite');

      const chunksStore = transaction.objectStore(CHUNKS_STORE);
      const recordingsStore = transaction.objectStore(RECORDINGS_STORE);
      const sessionsStore = transaction.objectStore(SESSIONS_STORE);

      chunksStore.clear();
      recordingsStore.clear();
      sessionsStore.clear();

      transaction.oncomplete = () => {
        console.log('[IndexedDB] All data cleared');
        resolve();
      };

      transaction.onerror = () => {
        console.error('[IndexedDB] Failed to clear data:', transaction.error);
        reject(transaction.error);
      };
    });
  }

  // ============================================================================
  // QUOTA MANAGEMENT METHODS
  // ============================================================================

  /**
   * ✅ FIX #4.4: Check available storage quota
   * Returns current usage and available storage
   */
  async checkStorageQuota(): Promise<{
    usage: number;
    quota: number;
    available: number;
    percentUsed: number;
  }> {
    if (!navigator.storage || !navigator.storage.estimate) {
      console.warn('[IndexedDB] Storage API not available');
      return { usage: 0, quota: 0, available: 0, percentUsed: 0 };
    }

    const estimate = await navigator.storage.estimate();
    const usage = estimate.usage || 0;
    const quota = estimate.quota || 0;
    const available = quota - usage;
    const percentUsed = quota > 0 ? (usage / quota) * 100 : 0;

    return { usage, quota, available, percentUsed };
  }

  /**
   * ✅ FIX #4.4: Clean up uploaded chunks to free space
   * Deletes chunks that have been successfully uploaded
   * Keeps only pending/uploading/failed chunks
   */
  async cleanupUploadedChunks(recordingId?: string): Promise<{
    deletedCount: number;
    freedBytes: number;
  }> {
    const db = await this.ensureDB();

    return new Promise(async (resolve, reject) => {
      try {
        // Get chunks to delete (only completed/uploaded chunks)
        const transaction = db.transaction([CHUNKS_STORE], 'readonly');
        const store = transaction.objectStore(CHUNKS_STORE);

        let request: IDBRequest;
        if (recordingId) {
          // Get chunks for specific recording
          const index = store.index('recordingId');
          request = index.getAll(recordingId);
        } else {
          // Get all chunks
          request = store.getAll();
        }

        request.onsuccess = async () => {
          const allChunks = request.result as StoredChunk[];

          // Filter to only uploaded chunks
          const uploadedChunks = allChunks.filter(c => c.uploadStatus === 'completed');

          let deletedCount = 0;
          let freedBytes = 0;

          // Delete uploaded chunks
          const deleteTransaction = db.transaction([CHUNKS_STORE], 'readwrite');
          const deleteStore = deleteTransaction.objectStore(CHUNKS_STORE);

          for (const chunk of uploadedChunks) {
            freedBytes += chunk.blob.size;
            deleteStore.delete(chunk.id);
            deletedCount++;
          }

          deleteTransaction.oncomplete = () => {
            console.log('[IndexedDB] Cleanup complete:', {
              deletedCount,
              freedMB: (freedBytes / 1024 / 1024).toFixed(2)
            });
            resolve({ deletedCount, freedBytes });
          };

          deleteTransaction.onerror = () => {
            console.error('[IndexedDB] Cleanup failed:', deleteTransaction.error);
            reject(deleteTransaction.error);
          };
        };

        request.onerror = () => {
          console.error('[IndexedDB] Failed to get chunks for cleanup:', request.error);
          reject(request.error);
        };
      } catch (error) {
        console.error('[IndexedDB] Cleanup error:', error);
        reject(error);
      }
    });
  }

  /**
   * ✅ FIX #4.4: Monitor quota during recording
   * Checks quota every 10 seconds and calls callbacks when limits reached
   */
  async monitorQuotaDuringRecording(
    onLowStorage: (percentUsed: number) => void,
    onQuotaExceeded: () => void
  ): Promise<() => void> {
    const checkInterval = setInterval(async () => {
      try {
        const quota = await this.checkStorageQuota();

        // Warning at 80% usage
        if (quota.percentUsed >= 80 && quota.percentUsed < 90) {
          console.warn(`[IndexedDB] ⚠️ Storage quota at ${quota.percentUsed.toFixed(1)}% - consider pausing recording`);
          onLowStorage(quota.percentUsed);
        }

        // Critical at 90% usage
        if (quota.percentUsed >= 90) {
          console.error(`[IndexedDB] ❌ Storage quota critical at ${quota.percentUsed.toFixed(1)}%`);

          // Try to free space by cleaning up uploaded chunks
          const freed = await this.cleanupUploadedChunks();

          if (freed.freedBytes > 0) {
            console.log(`[IndexedDB] ✅ Freed ${(freed.freedBytes / 1024 / 1024).toFixed(2)} MB by cleaning ${freed.deletedCount} uploaded chunks`);

            // Re-check quota after cleanup
            const newQuota = await this.checkStorageQuota();

            // If still critical after cleanup, must stop recording
            if (newQuota.percentUsed >= 90) {
              console.error('[IndexedDB] ❌ Storage still critical after cleanup - must stop recording');
              onQuotaExceeded();
            }
          } else {
            // No space can be freed - must stop recording
            console.error('[IndexedDB] ❌ No uploaded chunks to clean - must stop recording');
            onQuotaExceeded();
          }
        }
      } catch (error) {
        console.error('[IndexedDB] Error checking quota:', error);
      }
    }, 10000); // Check every 10 seconds

    // Return cleanup function to stop monitoring
    return () => {
      clearInterval(checkInterval);
      console.log('[IndexedDB] Stopped quota monitoring');
    };
  }

  /**
   * Close database
   */
  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
      this.dbPromise = null;
      console.log('[IndexedDB] Database closed');
    }
  }
}

// Singleton instance
export const indexedDBManager = new IndexedDBManager();
