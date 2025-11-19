/**
 * CrashRecoveryManager.ts
 *
 * Handles browser crash recovery for recordings
 * Prevents data loss when browser crashes, refreshes, or closes unexpectedly
 *
 * Based on Riverside.fm architecture:
 * - Persistent state every 5 seconds
 * - Auto-detect unfinished recordings on page load
 * - User prompts to resume/discard
 * - Resume uploads automatically
 */

import { indexedDBManager } from '../storage/IndexedDBManager';

export interface RecoveryState {
  recordingId: string;
  sessionId: string;
  recordingState: 'recording' | 'paused' | 'stopping';
  startTime: number;
  pausedTime: number;
  chunkIds: string[];
  totalSize: number;
  title: string;
  lastUpdated: number;
  projectId?: string | null;
}

interface CrashRecoveryConfig {
  persistInterval: number; // How often to save state (ms)
  maxRecoveryAge: number; // Max age of recoverable state (ms)
  storageKey: string; // LocalStorage key for recovery state
  onRecoveryDetected?: (state: RecoveryState) => void;
}

/**
 * CrashRecoveryManager
 *
 * Manages recording state persistence and recovery
 */
export class CrashRecoveryManager {
  private config: CrashRecoveryConfig;
  private persistInterval?: NodeJS.Timeout;
  private currentRecoveryState: RecoveryState | null = null;

  constructor(config: Partial<CrashRecoveryConfig> = {}) {
    this.config = {
      persistInterval: config.persistInterval || 5000, // 5 seconds
      maxRecoveryAge: config.maxRecoveryAge || 5 * 60 * 1000, // 5 minutes
      storageKey: config.storageKey || 'opus_recording_recovery',
      onRecoveryDetected: config.onRecoveryDetected
    };

    console.log('[CrashRecovery] Initialized with config:', {
      persistInterval: this.config.persistInterval,
      maxRecoveryAge: this.config.maxRecoveryAge
    });
  }

  /**
   * Check for recoverable recordings on app startup
   * Returns recovery state if found, null otherwise
   */
  checkForRecovery(): RecoveryState | null {
    try {
      const savedState = localStorage.getItem(this.config.storageKey);

      if (!savedState) {
        console.log('[CrashRecovery] No recovery state found');
        return null;
      }

      const recoveryState: RecoveryState = JSON.parse(savedState);

      // Check if state is too old
      const age = Date.now() - recoveryState.lastUpdated;
      if (age > this.config.maxRecoveryAge) {
        console.log('[CrashRecovery] Recovery state too old:', {
          age: Math.round(age / 1000) + 's',
          maxAge: Math.round(this.config.maxRecoveryAge / 1000) + 's'
        });
        this.clearRecoveryState();
        return null;
      }

      console.log('[CrashRecovery] 🔄 Found recoverable recording:', {
        recordingId: recoveryState.recordingId,
        state: recoveryState.recordingState,
        age: Math.round(age / 1000) + 's',
        chunks: recoveryState.chunkIds.length,
        title: recoveryState.title
      });

      // Notify callback if configured
      if (this.config.onRecoveryDetected) {
        this.config.onRecoveryDetected(recoveryState);
      }

      return recoveryState;

    } catch (error) {
      console.error('[CrashRecovery] Failed to check recovery state:', error);
      this.clearRecoveryState();
      return null;
    }
  }

  /**
   * Start persisting recording state
   * Call this when recording starts
   */
  startPersisting(initialState: RecoveryState): void {
    console.log('[CrashRecovery] 💾 Starting state persistence:', {
      recordingId: initialState.recordingId,
      interval: this.config.persistInterval
    });

    this.currentRecoveryState = initialState;

    // Save immediately
    this.persistState();

    // Start periodic saves
    this.persistInterval = setInterval(() => {
      this.persistState();
    }, this.config.persistInterval);
  }

  /**
   * Update recovery state
   * Call this when recording state changes (chunks added, paused, etc.)
   */
  updateState(updates: Partial<RecoveryState>): void {
    if (!this.currentRecoveryState) {
      console.warn('[CrashRecovery] Cannot update: no active recovery state');
      return;
    }

    this.currentRecoveryState = {
      ...this.currentRecoveryState,
      ...updates,
      lastUpdated: Date.now()
    };

    // Save immediately on important updates
    if (updates.recordingState || updates.chunkIds) {
      this.persistState();
    }
  }

  /**
   * Stop persisting (recording stopped successfully)
   */
  stopPersisting(): void {
    console.log('[CrashRecovery] Stopping state persistence');

    if (this.persistInterval) {
      clearInterval(this.persistInterval);
      this.persistInterval = undefined;
    }

    this.clearRecoveryState();
    this.currentRecoveryState = null;
  }

  /**
   * Persist current state to localStorage
   */
  private persistState(): void {
    if (!this.currentRecoveryState) {
      return;
    }

    try {
      this.currentRecoveryState.lastUpdated = Date.now();
      const serialized = JSON.stringify(this.currentRecoveryState);
      localStorage.setItem(this.config.storageKey, serialized);

      console.log('[CrashRecovery] 💾 State persisted:', {
        recordingId: this.currentRecoveryState.recordingId,
        chunks: this.currentRecoveryState.chunkIds.length,
        state: this.currentRecoveryState.recordingState
      });

    } catch (error) {
      console.error('[CrashRecovery] Failed to persist state:', error);
    }
  }

  /**
   * Clear recovery state from storage
   */
  clearRecoveryState(): void {
    localStorage.removeItem(this.config.storageKey);
    console.log('[CrashRecovery] 🗑️  Recovery state cleared');
  }

  /**
   * Resume recording from recovery state
   * Returns chunks that need to be re-uploaded
   */
  async resumeRecording(recoveryState: RecoveryState): Promise<{
    chunksToUpload: string[];
    uploadedChunks: string[];
  }> {
    console.log('[CrashRecovery] 🔄 Resuming recording:', recoveryState.recordingId);

    try {
      // Get all chunks for this recording from IndexedDB
      const allChunks = await indexedDBManager.getRecordingChunks(recoveryState.recordingId);

      // Separate uploaded vs pending chunks
      const uploadedChunks = allChunks
        .filter(c => c.uploadStatus === 'completed')
        .map(c => c.id);

      const chunksToUpload = allChunks
        .filter(c => c.uploadStatus !== 'completed')
        .map(c => c.id);

      console.log('[CrashRecovery] Recovery analysis:', {
        totalChunks: allChunks.length,
        uploaded: uploadedChunks.length,
        needUpload: chunksToUpload.length,
        recoveryChunks: recoveryState.chunkIds.length
      });

      // Verify chunk count matches recovery state
      if (allChunks.length !== recoveryState.chunkIds.length) {
        console.warn('[CrashRecovery] ⚠️ Chunk count mismatch:', {
          indexedDB: allChunks.length,
          recoveryState: recoveryState.chunkIds.length
        });
      }

      return {
        chunksToUpload,
        uploadedChunks
      };

    } catch (error) {
      console.error('[CrashRecovery] Failed to resume recording:', error);
      throw error;
    }
  }

  /**
   * Discard recovery state (user chose not to recover)
   */
  async discardRecovery(recordingId: string): Promise<void> {
    console.log('[CrashRecovery] 🗑️  Discarding recovery:', recordingId);

    try {
      // Delete chunks from IndexedDB
      const chunks = await indexedDBManager.getRecordingChunks(recordingId);
      await Promise.all(chunks.map(chunk => indexedDBManager.deleteChunk(chunk.id)));

      // Delete recording
      await indexedDBManager.deleteRecording(recordingId);

      // Clear recovery state
      this.clearRecoveryState();

      console.log('[CrashRecovery] ✅ Recovery discarded');

    } catch (error) {
      console.error('[CrashRecovery] Failed to discard recovery:', error);
      throw error;
    }
  }

  /**
   * Get current recovery state (for debugging)
   */
  getCurrentState(): RecoveryState | null {
    return this.currentRecoveryState;
  }

  /**
   * Check if currently persisting
   */
  isPersisting(): boolean {
    return this.persistInterval !== undefined;
  }

  /**
   * Cleanup
   */
  destroy(): void {
    console.log('[CrashRecovery] Destroying...');
    this.stopPersisting();
  }
}

/**
 * Singleton instance for global access
 */
export const crashRecoveryManager = new CrashRecoveryManager();

/**
 * React hook for recovery detection
 * Use this in your app initialization
 */
export function useRecoveryDetection(
  onRecoveryFound: (state: RecoveryState) => void
): void {
  // Check for recovery on mount
  if (typeof window !== 'undefined') {
    const recovery = crashRecoveryManager.checkForRecovery();
    if (recovery) {
      onRecoveryFound(recovery);
    }
  }
}
