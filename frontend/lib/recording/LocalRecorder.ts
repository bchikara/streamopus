import { logger } from '@/lib/logger';
import type { RecordingQualitySettings } from '@/types/recording';
import { StreamWaveformGenerator } from './StreamWaveformGenerator';

const VIDEO_QUALITY_BITRATES = {
  '480p': 500_000,
  '720p': 2_500_000,
  '1080p': 5_000_000,
  '4k': 20_000_000,
};

const AUDIO_QUALITY_BITRATES = {
  voice: 64_000,
  high: 192_000,
  maximum: 320_000,
  lossless: 1_500_000,
};

export interface RecorderOptions {
  stream: MediaStream;
  participantId: string;
  streamType: 'camera' | 'screen' | 'audio';
  qualitySettings: RecordingQualitySettings;
  /**
   * Called once with the recording Blob when recording stops. Upload happens in
   * a Web Worker.
   *
   * `truncated` = the stream died mid-take, so this blob is an INCOMPLETE
   * recording rather than a finished one. Callers must not report it as a clean
   * save. See docs/STUDIO_FUNCTIONAL_GAPS.md S-1.
   */
  onComplete: (blob: Blob, durationMs: number, truncated: boolean) => Promise<void>;
  onError?: (error: Error) => void;
  sourceStartOffset?: number;
  recordingId?: string;
  sourceId?: string;
  sourceName?: string;
}

export class LocalRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream;
  private participantId: string;
  private streamType: 'camera' | 'screen' | 'audio';
  private qualitySettings: RecordingQualitySettings;
  private onComplete: (blob: Blob, durationMs: number, truncated: boolean) => Promise<void>;
  private onError?: (error: Error) => void;
  private sourceStartOffset: number;
  private waveformGenerator: StreamWaveformGenerator | null = null;
  private recordingId: string | null = null;
  private sourceId: string | null = null;
  private sourceName: string | null = null;
  private collectedChunks: Blob[] = [];
  private startedAt: number = 0;
  private stopResolve: (() => void) | null = null;
  /**
   * Set when recording ended because the media stream died rather than because
   * the user asked to stop. The blob is then a TRUNCATED take, not a complete
   * one, and callers must be able to tell the difference — reporting a
   * truncated recording as a clean save is the worst outcome available here.
   * See docs/STUDIO_FUNCTIONAL_GAPS.md S-1.
   */
  private truncated = false;
  private truncationReason: string | null = null;
  // Tracks in-flight async work so stop() waits for everything
  private pendingWork: Promise<void>[] = [];

  constructor(options: RecorderOptions) {
    this.stream = options.stream;
    this.participantId = options.participantId;
    this.streamType = options.streamType;
    this.qualitySettings = options.qualitySettings;
    this.onComplete = options.onComplete;
    this.onError = options.onError;
    this.sourceStartOffset = options.sourceStartOffset ?? 0;
    this.recordingId = options.recordingId ?? null;
    this.sourceId = options.sourceId ?? null;
    this.sourceName = options.sourceName ?? null;

    if (this.recordingId) {
      // Bug 4 fix: extract audio track from any stream type so waveform always works
      const audioTrack = this.stream.getAudioTracks()[0];
      if (audioTrack) {
        const audioOnlyStream = new MediaStream([audioTrack]);
        this.waveformGenerator = new StreamWaveformGenerator(10, 10000);
        // start() is async but we fire it here; failures are non-fatal
        this.waveformGenerator.start(audioOnlyStream).catch((err) => {
          logger.error('[LocalRecorder] Waveform generator failed to start:', err);
          this.waveformGenerator = null;
        });
      }
    }
  }

  private getSupportedMimeType(type: 'video' | 'audio'): string {
    const videoTypes = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const audioTypes = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
    ];
    const types = type === 'video' ? videoTypes : audioTypes;
    for (const mimeType of types) {
      if (MediaRecorder.isTypeSupported(mimeType)) return mimeType;
    }
    return type === 'video' ? 'video/webm' : 'audio/webm';
  }

  private getRecorderOptions(): MediaRecorderOptions {
    const { videoQuality, audioQuality } = this.qualitySettings;
    if (this.streamType === 'audio') {
      return {
        mimeType: this.getSupportedMimeType('audio'),
        audioBitsPerSecond: (AUDIO_QUALITY_BITRATES as Record<string, number>)[audioQuality],
      };
    }
    return {
      mimeType: this.getSupportedMimeType('video'),
      videoBitsPerSecond: (VIDEO_QUALITY_BITRATES as Record<string, number>)[videoQuality],
      audioBitsPerSecond: (AUDIO_QUALITY_BITRATES as Record<string, number>)[audioQuality],
    };
  }

  async start(): Promise<void> {
    const tracks = this.stream.getTracks();
    const activeTracks = tracks.filter((t) => t.readyState === 'live');
    if (activeTracks.length === 0) {
      throw new Error(`Cannot start recording: no active tracks in ${this.streamType} stream`);
    }

    this.collectedChunks = [];
    this.startedAt = Date.now();
    const options = this.getRecorderOptions();
    this.mediaRecorder = new MediaRecorder(this.stream, options);

    this.mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        this.collectedChunks.push(event.data);
      }
    };

    this.mediaRecorder.onstop = async () => {
      const durationMs = Date.now() - this.startedAt;
      const blob = new Blob(this.collectedChunks, { type: this.collectedChunks[0]?.type || 'video/webm' });
      this.collectedChunks = [];

      // Bug 5 fix: track the promise and clean up immediately when resolved
      const work = this.onComplete(blob, durationMs, this.truncated).finally(() => {
        this.pendingWork = this.pendingWork.filter((p) => p !== work);
      });
      this.pendingWork.push(work);

      // Wait for onComplete before resolving stop()
      await work;

      if (this.stopResolve) {
        this.stopResolve();
        this.stopResolve = null;
      }
    };

    this.mediaRecorder.onerror = (event: Event) => {
      const error = new Error(`MediaRecorder error: ${(event as ErrorEvent).message || 'Unknown'}`);
      logger.error('[LocalRecorder]', error);
      this.onError?.(error);
    };

    // Monitor track ending (permission revocation, device disconnect)
    this.stream.getTracks().forEach((track) => {
      track.addEventListener('ended', () => {
        this.handleStreamInactive();
      });
    });

    // No timeslice — MediaRecorder collects the entire recording as one Blob
    this.mediaRecorder.start();
  }

  async stop(): Promise<void> {
    if (this.waveformGenerator) {
      this.waveformGenerator.stop();
      this.waveformGenerator.destroy();
      this.waveformGenerator = null;
    }

    if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') return;

    const stopPromise = new Promise<void>((resolve) => {
      this.stopResolve = resolve;
    });

    this.mediaRecorder.stop();
    await stopPromise;
  }

  pause(): void {
    if (this.mediaRecorder?.state === 'recording') {
      this.mediaRecorder.pause();
    }
  }

  resume(): void {
    if (this.mediaRecorder?.state === 'paused') {
      this.mediaRecorder.resume();
    }
  }

  getState(): RecordingState {
    return this.mediaRecorder?.state || 'inactive';
  }

  /**
   * Replace the MediaStream being recorded (e.g. after LiveKit reconnection).
   * Not yet supported: stop() routes the partial blob through onComplete, which the
   * orchestrator treats as the final segment and uses to finalize the recording. Wiring
   * this safely needs multi-segment upload + backend stitching (LAUNCH_READINESS Phase 4.2).
   * Throwing here keeps a mid-recording reconnect from silently finalizing the recording.
   */
  async replaceStream(_newStream: MediaStream): Promise<void> {
    throw new Error(
      'LocalRecorder.replaceStream is not supported yet — multi-segment recording (Phase 4.2) is required first',
    );
  }

  getWaveformGenerator(): StreamWaveformGenerator | null {
    return this.waveformGenerator;
  }

  private handleStreamInactive(): void {
    // Flag BEFORE stopping: onstop reads `truncated` to mark the blob, and stop()
    // resolves only after onComplete has run.
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.truncated = true;
      this.truncationReason = `The ${this.streamType} stream ended mid-recording`;
      logger.warn('[LocalRecorder] stream went inactive mid-recording — take will be truncated', {
        streamType: this.streamType,
        recordingId: this.recordingId,
        recordedMs: Date.now() - this.startedAt,
      });
      this.stop();
    }
    this.onError?.(new Error(`Media stream for ${this.streamType} became inactive`));
  }

  /** True when the take ended because the stream died, not because stop() was asked for. */
  wasTruncated(): boolean {
    return this.truncated;
  }

  getTruncationReason(): string | null {
    return this.truncationReason;
  }

  destroy(): void {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    this.mediaRecorder = null;
    if (this.waveformGenerator) {
      this.waveformGenerator.stop();
      this.waveformGenerator.destroy();
      this.waveformGenerator = null;
    }
  }
}
