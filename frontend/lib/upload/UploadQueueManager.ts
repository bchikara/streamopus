'use client';

import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import type { ChunkDetail, UploadStats } from '@/types/recording';

export type { ChunkDetail, UploadStats } from '@/types/recording';

class UploadQueueManagerClass {
  pause(): void {}
  resume(): void {}
  retryFailed(): void {}
  clearCompleted(): void {}

  getStats(): UploadStats {
    return recordingOrchestrator.getStats();
  }

  onStatusChange(callback: (stats: UploadStats) => void): () => void {
    return recordingOrchestrator.onStatsChange(callback);
  }

  onRecordingComplete(callback: (recordingId: string) => void): () => void {
    return recordingOrchestrator.onComplete(callback);
  }
}

export const uploadQueueManager = new UploadQueueManagerClass();
