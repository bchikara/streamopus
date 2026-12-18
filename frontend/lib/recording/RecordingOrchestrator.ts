'use client';

import { TakeRun } from './TakeRun';
import { takeJournal } from './takeJournal';
import { claimTake, releaseTake } from './takeLock';
import { logger } from '@/lib/logger';
import type { RecordingQualitySettings, StreamType, UploadStats } from '@/types/recording';

export interface OrchestratorStartOptions {
  recordingId: string;
  sessionId: string;
  projectId: string;
  participantId: string;
  streams: Partial<Record<StreamType, MediaStream>>;
  qualitySettings: RecordingQualitySettings;
  /** Name for the assembled Recording. */
  title?: string;
  /** When the take began on this device's clock, for someone joining or coming back mid-take (LocalRecorder takeOrigin). */
  takeOrigin?: number;
  /** Time the room spent paused between takeOrigin and now, for someone joining a take that was paused before. */
  pausedBeforeMs?: number;
  /** The room is paused right now: recorders start without media and begin on resume. */
  startPaused?: boolean;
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
   * The take ended while this stream's media was lost, so its tail is missing.
   * Distinct from `failed` (nothing usable landed) and from a clean
   * `completed`. A loss that RECOVERED mid-take is not truncation: the footage
   * on both sides is kept and stitched. See docs/STUDIO_FUNCTIONAL_GAPS.md S-1.
   */
  truncated?: boolean;
  /** Times the stream was lost and resumed in a new segment during this take. */
  interruptions?: number;
  /** Bytes the recorder has actually captured this take, and when it last did (ms epoch). */
  capturedBytes?: number;
  lastCaptureAt?: number;
  /** The room has the take paused: nothing is captured, and that is expected (not a stall). */
  paused?: boolean;
  /** Uploads are waiting for the network; recording carries on and they go up when it is back. */
  offline?: boolean;
  /** Browser storage for the crash journal is nearly full (lib/recording/storageGuard.ts). */
  storageLow?: boolean;
  /** The connection is slower than the recording: it keeps recording and finishes uploading after the take (qualityBudget.ts). */
  uploadBehind?: boolean;
  /** The camera was stepped down mid-take because the computer could not keep up; the plain sentence to show. */
  qualityNote?: string;
  /** Stretches the server filled because their segment never arrived (seconds into the take). */
  gaps?: Array<{ fromSec: number; toSec: number }>;
}

type ProgressListener = (entries: PerStreamProgress[]) => void;
type CompleteListener = (recordingId: string) => void;

/**
 * Records every local stream of a take and gets it to the server. Each take is
 * a TakeRun (lib/recording/TakeRun.ts) that owns its recorders, uploads and
 * outcome; the orchestrator keeps the one being recorded plus any earlier take
 * still uploading or assembling, and reports their combined progress.
 */
class RecordingOrchestratorImpl {
  /** The take being recorded (until it settles). */
  private current: TakeRun | null = null;
  /** Every take not yet settled, including earlier ones still uploading. */
  private runs: Set<TakeRun> = new Set();
  private progressListeners: Set<ProgressListener> = new Set();
  private completeListeners: Set<CompleteListener> = new Set();
  private statsListeners: Set<(stats: UploadStats) => void> = new Set();

  isRecording(): boolean {
    return this.runs.size > 0;
  }

  getCurrentRecordingId(): string | null {
    return this.current?.id ?? null;
  }

  /** The take still capturing right now; null once stopped, even while its uploads finish. */
  getRecordingTakeId(): string | null {
    return this.current && this.current !== this.stopped ? this.current.id : null;
  }

  /** The current take after stop(), until it settles or a new take starts. */
  private stopped: TakeRun | null = null;

  async start(options: OrchestratorStartOptions): Promise<void> {
    // Synchronous re-entry guard: two near-simultaneous start() calls for the
    // same take (recovery response racing the late-join broadcast) must not both proceed.
    if (this.current?.id === options.recordingId) {
      logger.debug('[RecordingOrchestrator] start ignored — already recording this recordingId', { recordingId: options.recordingId });
      return;
    }
    // Best effort: recording never waits for the lock, it only tells other tabs this take is being handled here.
    void claimTake(options.recordingId);
    const previous = this.current;
    const run = new TakeRun(options, { onChange: () => this.emitProgress(), onSettled: (r) => this.settle(r) });
    this.current = run;
    this.runs.add(run);
    if (previous) {
      // The earlier take ends here but keeps uploading and settles on its own, under its own id.
      logger.warn('[RecordingOrchestrator] start called while a take is active — ending it first', { previous: previous.id });
      await previous.stop();
    }
    await run.start();
  }

  /**
   * Takes this person recorded that never finished uploading because the page
   * crashed or closed (lib/recording/takeJournal.ts), other than the one the
   * room is recording now: upload what is left and declare them, so their part
   * of those takes is assembled after all. Call once the room has said which
   * take, if any, is running (a running take recovers inside its own run).
   */
  async recoverAbandoned(participantId: string, runningTakeId: string | null, qualitySettings: RecordingQualitySettings): Promise<void> {
    for (const takeId of await takeJournal.pendingTakes(participantId)) {
      if (takeId === runningTakeId) continue;
      await this.recoverTake(participantId, takeId, qualitySettings);
    }
  }

  /**
   * Upload what this device kept of one take and declare it (the same path a
   * studio rejoin takes). Skipped when the take is busy here or in another tab
   * (lib/recording/takeLock.ts). 'started' resolves once the run is going; it
   * settles through onComplete like any other take.
   */
  async recoverTake(participantId: string, takeId: string, qualitySettings: RecordingQualitySettings): Promise<'started' | 'busy' | 'none'> {
    if (Array.from(this.runs).some((r) => r.id === takeId)) return 'busy';
    const first = (await takeJournal.segmentsOf(takeId, participantId))[0];
    if (!first) return 'none';
    if (!(await claimTake(takeId))) return 'busy';
    logger.info('[RecordingOrchestrator] recovering a take left by a crash', { takeId });
    const run = new TakeRun(
      { recordingId: takeId, sessionId: first.sessionId, projectId: first.projectId, participantId, streams: {}, qualitySettings, title: first.title },
      { onChange: () => this.emitProgress(), onSettled: (r) => this.settle(r) },
    );
    this.runs.add(run);
    try {
      await run.start();
    } catch (err) {
      this.runs.delete(run);
      releaseTake(takeId);
      throw err;
    }
    return 'started';
  }

  /** Feed the current local streams (call whenever LiveKit reports them); safe to call on every republish. */
  updateStreams(streams: Partial<Record<StreamType, MediaStream>>): void {
    this.current?.updateStreams(streams);
  }

  /** Pause the take being recorded (the room paused it). No-op once stopped. */
  pause(at?: number): void {
    if (this.current && this.current !== this.stopped) this.current.pause(at);
  }

  resume(at?: number): void {
    if (this.current && this.current !== this.stopped) this.current.resume(at);
  }

  isPaused(): boolean {
    return Boolean(this.current && this.current !== this.stopped && this.current.isPaused());
  }

  async stop(): Promise<void> {
    // Uploads continue; the run stays listed until it settles so stats keep reflecting in-flight work.
    this.stopped = this.current;
    await this.current?.stop();
  }

  /**
   * Resolves once every take has settled (saved on the server OR failed).
   * Returns the number of streams that FAILED. Settling is not succeeding:
   * clearing the crash marker on a failed run destroys the only record that
   * footage never reached the server.
   */
  async waitForUploads(): Promise<number> {
    if (!this.hasPendingUploads()) return this.computeStats(this.snapshot()).failed;
    return new Promise<number>((resolve) => {
      const unsubscribe = this.onStatsChange((stats) => {
        if (stats.uploading === 0) {
          unsubscribe();
          resolve(stats.failed);
        }
      });
    });
  }

  hasPendingUploads(): boolean {
    return this.snapshot().some(({ status }) => status === 'recording' || status === 'uploading');
  }

  abort(): void {
    this.runs.forEach((run) => { run.abort(); releaseTake(run.id); });
    this.runs.clear();
    this.current = null;
    this.emitProgress();
  }

  private settle(run: TakeRun): void {
    releaseTake(run.id);
    this.completeListeners.forEach((listener) => {
      try {
        listener(run.id);
      } catch (err) {
        logger.error('[RecordingOrchestrator] complete listener threw', err as Error);
      }
    });
    // Emit the SETTLED totals while the run is still listed, then drop it without
    // emitting again: a zeroed stats event would overwrite the outcome the UI shows.
    this.emitProgress();
    this.runs.delete(run);
    if (this.current === run) this.current = null;
  }

  private snapshot(): PerStreamProgress[] {
    return Array.from(this.runs).flatMap((run) => run.snapshot());
  }

  private emitProgress(): void {
    const entries = this.snapshot();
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
    const stats: UploadStats = {
      queued: 0, uploading: 0, completed: 0, failed: 0, truncated: 0, uploadSpeed: 0, uploadedSize: 0, totalSize: 0,
    };
    entries.forEach((e) => {
      if (e.status === 'uploading' || e.status === 'recording') stats.uploading++;
      else if (e.status === 'completed') stats.completed++;
      else if (e.status === 'failed') stats.failed++;
      if (e.truncated) stats.truncated = (stats.truncated ?? 0) + 1;
      stats.uploadedSize += e.uploadedBytes;
      stats.totalSize += e.totalBytes;
      stats.uploadSpeed += e.speed;
    });
    return stats;
  }

  getStats(): UploadStats {
    return this.computeStats(this.snapshot());
  }

  getActiveStreams(): PerStreamProgress[] {
    return this.snapshot();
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
