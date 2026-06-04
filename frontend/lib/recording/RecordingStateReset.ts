import { logger } from '@/lib/logger';
/**
 * Recording State Reset Utility
 *
 * Emergency reset function to recover from stuck states
 * Use this when the recording system gets into an inconsistent state
 */

export class RecordingStateReset {
  /**
   * Full reset - clears all recording state and storage
   * WARNING: This will delete ALL local recording data!
   */
  static async emergencyReset(): Promise<void> {

    try {
      // 1. Clear localStorage
      const keysToRemove = [
        'activeSessionId',
        'activeRecordingId',
        'uploadMode',
        'recordingSettings',
        'crashRecoveryState'
      ];

      keysToRemove.forEach(key => {
        localStorage.removeItem(key);
      });

      // 2. Clear IndexedDB
      await new Promise<void>((resolve, reject) => {
        const deleteRequest = indexedDB.deleteDatabase('OpusRecordingDB');

        deleteRequest.onsuccess = () => {
          resolve();
        };

        deleteRequest.onerror = () => {
          logger.error('[RecordingStateReset] ❌ Failed to delete IndexedDB:', deleteRequest.error);
          reject(deleteRequest.error);
        };

        deleteRequest.onblocked = () => {
        };
      });

      // 3. Clear session storage
      sessionStorage.clear();


      // Show user message
      alert('Recording state has been reset. Please refresh the page to continue.');

    } catch (error) {
      logger.error('[RecordingStateReset] ❌ Emergency reset failed:', error);
      throw error;
    }
  }

  /**
   * Soft reset - clears only current session data
   * Preserves other recordings in IndexedDB
   */
  static async softReset(_sessionId?: string): Promise<void> {

    try {
      // Clear active session markers
      localStorage.removeItem('activeSessionId');
      localStorage.removeItem('activeRecordingId');


    } catch (error) {
      logger.error('[RecordingStateReset] Soft reset failed:', error);
      throw error;
    }
  }

  /**
   * Check system health
   */
  static async checkHealth(): Promise<{
    isHealthy: boolean;
    issues: string[];
    suggestions: string[];
  }> {
    const issues: string[] = [];
    const suggestions: string[] = [];

    // Check IndexedDB
    try {
      const estimate = await navigator.storage.estimate();
      const percentUsed = ((estimate.usage || 0) / (estimate.quota || 1)) * 100;

      if (percentUsed > 90) {
        issues.push(`Storage ${percentUsed.toFixed(0)}% full`);
        suggestions.push('Free up browser storage or use emergency reset');
      }
    } catch {
      issues.push('Cannot access storage');
      suggestions.push('Check browser permissions');
    }

    // Check for stuck sessions
    const activeSessionId = localStorage.getItem('activeSessionId');
    const activeRecordingId = localStorage.getItem('activeRecordingId');

    if (activeSessionId && activeRecordingId) {
      issues.push('Active recording session found from previous session');
      suggestions.push('Use soft reset to clear stuck session');
    }

    return {
      isHealthy: issues.length === 0,
      issues,
      suggestions
    };
  }
}

// Expose globally for emergency use in console
if (typeof window !== 'undefined') {
  (window as Window & { RecordingStateReset?: typeof RecordingStateReset }).RecordingStateReset = RecordingStateReset;
}
