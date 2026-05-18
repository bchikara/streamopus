import { logger } from '@/lib/logger';
import type { RecordingChunk, Recording } from '@/types/recording';

const DB_NAME = 'OpusRecordingDB';
const DB_VERSION = 2;
const CHUNKS_STORE = 'chunks';
const RECORDINGS_STORE = 'recordings';
const SESSIONS_STORE = 'sessions';

export interface StoredChunk extends RecordingChunk {
  recordingId: string;
  sessionId: string;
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
  recordingIds: string[];
  totalSize: number;
  chunkCount: number;
  uploadedCount: number;
  status: 'active' | 'ended' | 'uploading' | 'completed';
  projectId?: string;
}

export class IndexedDBManager {
  private db: IDBDatabase | null = null;
  private dbPromise: Promise<IDBDatabase> | null = null;

  async deleteOldDatabase(): Promise<void> {
    return new Promise((resolve, reject) => {
      const deleteRequest = indexedDB.deleteDatabase(DB_NAME);

      deleteRequest.onsuccess = () => {
        this.db = null;
        this.dbPromise = null;
        resolve();
      };

      deleteRequest.onerror = () => {
        logger.error('[IndexedDB] Failed to delete old database:', deleteRequest.error);
        reject(deleteRequest.error);
      };
    });
  }

  async init(): Promise<void> {
    if (this.db) return;
    if (this.dbPromise) {
      await this.dbPromise;
      return;
    }

    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        logger.error('[IndexedDB] Failed to open database:', request.error);
        reject(request.error);
      };

      request.onsuccess = () => {
        this.db = request.result;
        resolve(this.db);
      };

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        const oldVersion = event.oldVersion;

        // Create chunks store
        if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
          const chunksStore = db.createObjectStore(CHUNKS_STORE, { keyPath: 'id' });
          chunksStore.createIndex('sessionId', 'sessionId', { unique: false });
          chunksStore.createIndex('recordingId', 'recordingId', { unique: false });
          chunksStore.createIndex('uploadStatus', 'uploadStatus', { unique: false });
          chunksStore.createIndex('timestamp', 'timestamp', { unique: false });
        } else if (oldVersion < 2) {
          // Add recordingId index to existing chunks store
          const transaction = (event.target as IDBOpenDBRequest).transaction;
          const chunksStore = transaction?.objectStore(CHUNKS_STORE);
          if (chunksStore && !chunksStore.indexNames.contains('recordingId')) {
            chunksStore.createIndex('recordingId', 'recordingId', { unique: false });
          }
        }

        // Create recordings store
        if (!db.objectStoreNames.contains(RECORDINGS_STORE)) {
          const recordingsStore = db.createObjectStore(RECORDINGS_STORE, { keyPath: 'id' });
          recordingsStore.createIndex('sessionId', 'sessionId', { unique: false });
          recordingsStore.createIndex('projectId', 'projectId', { unique: false });
          recordingsStore.createIndex('status', 'status', { unique: false });
          recordingsStore.createIndex('startTime', 'startTime', { unique: false });
        }

        // Create sessions store
        if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
          db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
        }
      };
    });

    await this.dbPromise;
  }

  private async ensureDB(): Promise<IDBDatabase> {
    if (!this.db) {
      await this.init();
    }
    if (!this.db) {
      throw new Error('Database not initialized');
    }
    return this.db;
  }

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
        resolve();
      };

      request.onerror = () => {
        logger.error('[IndexedDB] Failed to save chunk:', request.error);
        reject(request.error);
      };
    });
  }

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
        logger.error('[IndexedDB] Failed to get chunk:', request.error);
        reject(request.error);
      };
    });
  }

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
        logger.error('[IndexedDB] Failed to get session chunks:', request.error);
        reject(request.error);
      };
    });
  }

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
        logger.error('[IndexedDB] Failed to get chunks by status:', request.error);
        reject(request.error);
      };
    });
  }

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
        resolve();
      };

      request.onerror = () => {
        logger.error('[IndexedDB] Failed to update chunk status:', request.error);
        reject(request.error);
      };
    });
  }

  async deleteChunk(chunkId: string): Promise<void> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([CHUNKS_STORE], 'readwrite');
      const store = transaction.objectStore(CHUNKS_STORE);
      const request = store.delete(chunkId);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        logger.error('[IndexedDB] Failed to delete chunk:', request.error);
        reject(request.error);
      };
    });
  }

  async deleteSessionChunks(sessionId: string): Promise<void> {
    const chunks = await this.getSessionChunks(sessionId);
    const deletePromises = chunks.map((chunk) => this.deleteChunk(chunk.id!));
    await Promise.all(deletePromises);
  }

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
        logger.error('[IndexedDB] Failed to get recording chunks:', request.error);
        reject(request.error);
      };
    });
  }

  async saveRecording(recording: StoredRecording): Promise<void> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([RECORDINGS_STORE], 'readwrite');
      const store = transaction.objectStore(RECORDINGS_STORE);
      const request = store.put(recording);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        logger.error('[IndexedDB] Failed to save recording:', request.error);
        reject(request.error);
      };
    });
  }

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
        logger.error('[IndexedDB] Failed to get recording:', request.error);
        reject(request.error);
      };
    });
  }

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
        logger.error('[IndexedDB] Failed to get session recordings:', request.error);
        reject(request.error);
      };
    });
  }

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
        logger.error('[IndexedDB] Failed to get recordings by status:', request.error);
        reject(request.error);
      };
    });
  }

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
        logger.error('[IndexedDB] Failed to get all recordings:', request.error);
        reject(request.error);
      };
    });
  }

  async updateRecording(recording: StoredRecording): Promise<void> {
    await this.saveRecording(recording);
  }

  async deleteRecording(recordingId: string): Promise<void> {
    const db = await this.ensureDB();

    const chunks = await this.getRecordingChunks(recordingId);
    await Promise.all(chunks.map((chunk) => this.deleteChunk(chunk.id!)));

    // Delete the recording
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([RECORDINGS_STORE], 'readwrite');
      const store = transaction.objectStore(RECORDINGS_STORE);
      const request = store.delete(recordingId);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        logger.error('[IndexedDB] Failed to delete recording:', request.error);
        reject(request.error);
      };
    });
  }

  async saveSession(session: StoredSession): Promise<void> {
    const db = await this.ensureDB();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([SESSIONS_STORE], 'readwrite');
      const store = transaction.objectStore(SESSIONS_STORE);
      const request = store.put(session);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        logger.error('[IndexedDB] Failed to save session:', request.error);
        reject(request.error);
      };
    });
  }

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
        logger.error('[IndexedDB] Failed to get session:', request.error);
        reject(request.error);
      };
    });
  }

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
        logger.error('[IndexedDB] Failed to get all sessions:', request.error);
        reject(request.error);
      };
    });
  }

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
        resolve();
      };

      transaction.onerror = () => {
        logger.error('[IndexedDB] Failed to clear data:', transaction.error);
        reject(transaction.error);
      };
    });
  }

  async checkStorageQuota(): Promise<{
    usage: number;
    quota: number;
    available: number;
    percentUsed: number;
  }> {
    if (!navigator.storage || !navigator.storage.estimate) {
      return { usage: 0, quota: 0, available: 0, percentUsed: 0 };
    }

    const estimate = await navigator.storage.estimate();
    const usage = estimate.usage || 0;
    const quota = estimate.quota || 0;
    const available = quota - usage;
    const percentUsed = quota > 0 ? (usage / quota) * 100 : 0;

    return { usage, quota, available, percentUsed };
  }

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
          const uploadedChunks = allChunks.filter((c) => c.uploadStatus === 'completed');

          let deletedCount = 0;
          let freedBytes = 0;

          const deleteTransaction = db.transaction([CHUNKS_STORE], 'readwrite');
          const deleteStore = deleteTransaction.objectStore(CHUNKS_STORE);

          for (const chunk of uploadedChunks) {
            freedBytes += chunk.blob?.size ?? 0;
            deleteStore.delete(chunk.id!);
            deletedCount++;
          }

          deleteTransaction.oncomplete = () => {
            resolve({ deletedCount, freedBytes });
          };

          deleteTransaction.onerror = () => {
            logger.error('[IndexedDB] Cleanup failed:', deleteTransaction.error);
            reject(deleteTransaction.error);
          };
        };

        request.onerror = () => {
          logger.error('[IndexedDB] Failed to get chunks for cleanup:', request.error);
          reject(request.error);
        };
      } catch (error) {
        logger.error('[IndexedDB] Cleanup error:', error);
        reject(error);
      }
    });
  }

  async monitorQuotaDuringRecording(
    onLowStorage: (percentUsed: number) => void,
    onQuotaExceeded: () => void
  ): Promise<() => void> {
    const checkInterval = setInterval(async () => {
      try {
        const quota = await this.checkStorageQuota();

        if (quota.percentUsed >= 80 && quota.percentUsed < 90) {
          onLowStorage(quota.percentUsed);
        }

        if (quota.percentUsed >= 90) {
          logger.error(`[IndexedDB] Storage quota critical at ${quota.percentUsed.toFixed(1)}%`);
          const freed = await this.cleanupUploadedChunks();

          if (freed.freedBytes > 0) {
            const newQuota = await this.checkStorageQuota();
            if (newQuota.percentUsed >= 90) {
              logger.error('[IndexedDB] Storage still critical after cleanup');
              onQuotaExceeded();
            }
          } else {
            logger.error('[IndexedDB] No uploaded chunks to clean - stopping recording');
            onQuotaExceeded();
          }
        }
      } catch (error) {
        logger.error('[IndexedDB] Error checking quota:', error);
      }
    }, 10000);

    return () => {
      clearInterval(checkInterval);
    };
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
      this.dbPromise = null;
    }
  }
}

// Singleton instance
export const indexedDBManager = new IndexedDBManager();