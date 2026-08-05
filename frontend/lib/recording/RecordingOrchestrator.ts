'use client';

import { LocalRecorder } from './LocalRecorder';
import { RecordingUploadWorker } from '@/lib/upload/RecordingUploadWorker';
import { logger } from '@/lib/logger';
import type { RecordingQualitySettings, StreamType, UploadStats } from '@/types/recording';

export interface OrchestratorStartOptions {
  recordingId: string;
  sessionId: string;
  projectId: string;
  participantId: string;
  streams: Partial<Record<StreamType, MediaStream>>;
  qualitySettings: RecordingQualitySettings;
}

export interface PerStreamProgress {
  streamType: StreamType;
  participantId: string;
  recordingId: string;
  percent: number;
  uploadedBytes: number;
  totalBytes: number;
  speed: number;
  status: 'recording' | 'uploading' | 'completed' | 'failed';
  error?: string;
  /**
   * The stream died mid-take, so this track uploaded successfully but holds an
   * INCOMPLETE recording. Distinct from `failed` (nothing landed) and from a
   * clean `completed` — silently reporting a truncated take as saved is the
   * worst outcome available. See docs/STUDIO_FUNCTIONAL_GAPS.md S-1.
   */
  truncated?: boolean;
}

type ProgressListener = (entries: PerStreamProgress[]) => void;
type CompleteListener = (recordingId: string) => void;

interface ActiveStream {
  recorder: LocalRecorder;
  worker: RecordingUploadWorker | null;
  progress: PerStreamProgress;
}

class RecordingOrchestratorImpl {
  private active: Map<StreamType, ActiveStream> = new Map();
  private currentRecordingId: string | null = null;
  private currentParticipantId: string | null = null;
  private progressListeners: Set<ProgressListener> = new Set();
  private completeListeners: Set<CompleteListener> = new Set();
  private statsListeners: Set<(stats: UploadStats) => void> = new Set();

  /** True while at least one stream is actively recording. */
  isRecording(): boolean {
    return this.active.size > 0;
  }

  /** The recordingId currently being recorded, or null if idle. */
  getCurrentRecordingId(): string | null {
    return this.currentRecordingId;
  }

  async start(options: OrchestratorStartOptions): Promise<void> {
    // Synchronous re-entry guard: currentRecordingId is set before any await, so
    // two near-simultaneous start() calls for the same recording (e.g. the
    // query-recording-state recovery response racing the late-join recording-started
    // broadcast) don't both proceed and restart — which would drop the live segment.
    if (this.currentRecordingId === options.recordingId) {
      logger.debug('[RecordingOrchestrator] start ignored — already recording this recordingId', {
        recordingId: options.recordingId,
      });
      return;
    }

    if (this.active.size > 0 || this.currentRecordingId !== null) {
      logger.warn('[RecordingOrchestrator] start called while active — stopping previous first');
      await this.stop();
    }

    // Claim the recordingId synchronously (before any further await) so a racing
    // start() for the same id hits the guard above instead of double-starting.
    this.currentRecordingId = options.recordingId;
    this.currentParticipantId = options.participantId;

    const entries = Object.entries(options.streams) as [StreamType, MediaStream | undefined][];
    for (const [streamType, stream] of entries) {
      if (!stream) continue;
      await this.startStream(streamType, stream, options);
    }
  }

  private async startStream(
    streamType: StreamType,
    stream: MediaStream,
    options: OrchestratorStartOptions,
  ): Promise<void> {
    const progress: PerStreamProgress = {
      streamType,
      participantId: options.participantId,
      recordingId: options.recordingId,
      percent: 0,
      uploadedBytes: 0,
      totalBytes: 0,
      speed: 0,
      status: 'recording',
    };

    const recorder = new LocalRecorder({
      stream,
      participantId: options.participantId,
      streamType,
      qualitySettings: options.qualitySettings,
      recordingId: options.recordingId,
      onComplete: async (blob, _durationMs, truncated) => {
        if (truncated) {
          progress.truncated = true;
          logger.warn('[RecordingOrchestrator] track truncated mid-recording', {
            streamType, recordingId: options.recordingId, bytes: blob.size,
          });
        }
        await this.handleBlobReady(streamType, blob, options);
      },
      onError: (error) => {
        progress.status = 'failed';
        progress.error = error.message;
        this.emitProgress();
      },
    });

    this.active.set(streamType, { recorder, worker: null, progress });

    try {
      await recorder.start();
    } catch (error) {
      progress.status = 'failed';
      progress.error = error instanceof Error ? error.message : String(error);
      this.emitProgress();
      throw error;
    }

    this.emitProgress();
  }

  private async handleBlobReady(
    streamType: StreamType,
    blob: Blob,
    options: OrchestratorStartOptions,
  ): Promise<void> {
    const entry = this.active.get(streamType);
    if (!entry) return;

    entry.progress.status = 'uploading';
    entry.progress.totalBytes = blob.size;
    this.emitProgress();

    const worker = new RecordingUploadWorker({
      onProgress: (p) => {
        entry.progress.percent = p.percent;
        entry.progress.uploadedBytes = p.uploadedBytes;
        entry.progress.totalBytes = p.totalBytes;
        entry.progress.speed = p.speed;
        this.emitProgress();
      },
      onComplete: () => {
        entry.progress.status = 'completed';
        entry.progress.percent = 100;
        entry.progress.uploadedBytes = entry.progress.totalBytes;
        this.emitProgress();
        this.checkAllComplete(options.recordingId);
      },
      onError: (error) => {
        entry.progress.status = 'failed';
        entry.progress.error = error.message;
        logger.error('[RecordingOrchestrator] upload failed', error);
        this.emitProgress();
        // A failure is also a settled outcome, so it has to re-check for
        // all-done. Without this, a failure on the LAST outstanding track left
        // the run permanently unsettled: no complete event, no final stats, and
        // the UI stuck on "Saving your recording" indefinitely.
        this.checkAllComplete(options.recordingId);
      },
    });

    entry.worker = worker;
    worker.upload(blob, {
      participantId: options.participantId,
      streamType,
      recordingId: options.recordingId,
      projectId: options.projectId,
      sessionId: options.sessionId,
    });
  }

  async stop(): Promise<void> {
    // Capture entries before clearing — recorder.stop() triggers onComplete which
    // assigns workers into the same entry, and we don't want to lose those refs.
    const entries = Array.from(this.active.values());
    const stopPromises = entries.map(({ recorder }) =>
      recorder.stop().catch((err) => logger.error('[RecordingOrchestrator] recorder stop failed', err)),
    );
    await Promise.all(stopPromises);
    // Recorders are done; uploads continue in their workers and resolve via onComplete.
    // We keep entries in `active` until the worker reports completion, so getStats()
    // and progress events still reflect in-flight uploads. Clearing happens in
    // checkAllComplete or on abort()/next start().
  }

  /**
   * Resolves once every active stream has settled — uploaded OR failed. Call
   * after stop() to guarantee blobs are flushed to R2 before tearing down the
   * tab. Resolves immediately if there is no in-flight work.
   *
   * Returns the number of streams that FAILED. Settling is not the same as
   * succeeding, and callers that treat it that way lose data: clearing the
   * crash marker on a failed run destroys the only record that footage never
   * reached R2.
   */
  async waitForUploads(): Promise<number> {
    const countFailed = () =>
      Array.from(this.active.values()).filter(({ progress }) => progress.status === 'failed').length;
    const pending = () =>
      Array.from(this.active.values()).some(
        ({ progress }) => progress.status === 'recording' || progress.status === 'uploading',
      );
    if (!pending()) return countFailed();

    // checkAllComplete clears `active` once everything settles, so capture the
    // failure count at the moment we observe settlement rather than after.
    return new Promise<number>((resolve) => {
      const unsubscribe = this.onStatsChange((stats) => {
        if (!pending()) {
          unsubscribe();
          resolve(stats.failed);
        }
      });
    });
  }

  hasPendingUploads(): boolean {
    return Array.from(this.active.values()).some(
      ({ progress }) => progress.status === 'recording' || progress.status === 'uploading',
    );
  }

  abort(): void {
    this.active.forEach(({ recorder, worker }) => {
      try {
        recorder.destroy();
      } catch (err) {
        logger.debug('[RecordingOrchestrator] destroy failed', { err: String(err) });
      }
      worker?.abort();
    });
    this.active.clear();
    this.currentRecordingId = null;
    this.currentParticipantId = null;
    this.emitProgress();
  }

  private checkAllComplete(recordingId: string): void {
    const allDone = Array.from(this.active.values()).every(
      ({ progress }) => progress.status === 'completed' || progress.status === 'failed',
    );
    if (!allDone) return;

    this.completeListeners.forEach((listener) => {
      try {
        listener(recordingId);
      } catch (err) {
        logger.error('[RecordingOrchestrator] complete listener threw', err as Error);
      }
    });

    // Emit the SETTLED totals before clearing. Clearing first (the previous
    // order) meant the last stats event was computed from an empty map, so
    // `completed` went straight to 0 and the UI could never distinguish
    // "finished" from "nothing happened" — which is why the upload pill sat on
    // "Saving your recording" forever instead of confirming.
    this.emitProgress();

    // Now reset so the next recording starts clean. This deliberately does NOT
    // emit again: a zeroed stats event would immediately overwrite the settled
    // one above. Listeners keep the final numbers until the next recording
    // starts and emits its own.
    this.active.clear();
    this.currentRecordingId = null;
    this.currentParticipantId = null;
  }

  private emitProgress(): void {
    const entries = Array.from(this.active.values()).map((a) => ({ ...a.progress }));
    this.progressListeners.forEach((listener) => {
      try {
        listener(entries);
      } catch (err) {
        logger.error('[RecordingOrchestrator] progress listener threw', err as Error);
      }
    });

    const stats = this.computeStats(entries);
    this.statsListeners.forEach((listener) => {
      try {
        listener(stats);
      } catch (err) {
        logger.error('[RecordingOrchestrator] stats listener threw', err as Error);
      }
    });
  }

  private computeStats(entries: PerStreamProgress[]): UploadStats {
    let uploading = 0;
    let completed = 0;
    let failed = 0;
    let truncated = 0;
    let uploadedSize = 0;
    let totalSize = 0;
    let speed = 0;

    entries.forEach((e) => {
      if (e.status === 'uploading' || e.status === 'recording') uploading++;
      else if (e.status === 'completed') completed++;
      else if (e.status === 'failed') failed++;
      if (e.truncated) truncated++;
      uploadedSize += e.uploadedBytes;
      totalSize += e.totalBytes;
      speed += e.speed;
    });

    return {
      queued: 0,
      uploading,
      completed,
      failed,
      truncated,
      uploadSpeed: speed,
      uploadedSize,
      totalSize,
    };
  }

  getStats(): UploadStats {
    const entries = Array.from(this.active.values()).map((a) => a.progress);
    return this.computeStats(entries);
  }

  getActiveStreams(): PerStreamProgress[] {
    return Array.from(this.active.values()).map((a) => ({ ...a.progress }));
  }

  onProgress(listener: ProgressListener): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  onStatsChange(listener: (stats: UploadStats) => void): () => void {
    this.statsListeners.add(listener);
    return () => this.statsListeners.delete(listener);
  }

  onComplete(listener: CompleteListener): () => void {
    this.completeListeners.add(listener);
    return () => this.completeListeners.delete(listener);
  }
}

export const recordingOrchestrator = new RecordingOrchestratorImpl();
