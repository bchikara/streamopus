import { logger } from '@/lib/logger';
import type { RecordingQualitySettings } from '@/types/recording';
import { StreamWaveformGenerator } from './StreamWaveformGenerator';
import { PcmRecorder } from './PcmRecorder';
import { segmentOffsetMs } from './takePauses';
import { asFrameRate, audioBitrate, codecOfMime, isVideoQuality, pickVideoMime, recordedSetting, videoBitrate } from './qualityBudget';


/**
 * One continuous stretch of recorded media. A take is one or more segments:
 * a new one starts whenever the recorded stream dies and a replacement arrives
 * (LiveKit republish, device switch, camera toggled off). The server stitches
 * them back into one track. See docs/STUDIO_FUNCTIONAL_GAPS.md S-1.
 *
 * The recorder never holds a segment's media: every chunk goes straight to
 * `onSegmentChunk`, which journals and uploads it while recording continues
 * (lib/upload/streamingSegment.ts), so a two-hour take costs no more memory
 * than a two-second one.
 */
export interface SegmentInfo {
  /** 0-based and contiguous: an empty segment is never announced and uses no index. */
  index: number;
  /** Start of this segment, ms from the start of the take. */
  startOffsetMs: number;
  mimeType: string;
}

export interface RecordedSegment extends SegmentInfo {
  durationMs: number;
  /** Bytes captured in this segment. */
  bytes: number;
}

/** How often a chunk is handed over while recording (the most a crash can lose). */
const CHUNK_MS = 2000;

export interface TakeSummary {
  /** Segments emitted through onSegment. 0 means nothing was captured. */
  segmentCount: number;
  /**
   * The take ended while media was lost (the tail after the last loss is
   * missing). Mid-take losses that recovered are NOT truncation — they are
   * counted in `interruptions` and the footage on both sides is kept.
   */
  truncated: boolean;
  interruptions: number;
}

export interface RecorderOptions {
  stream: MediaStream;
  participantId: string;
  /** 'wav' = the mic again, as lossless 48 kHz WAV (PcmRecorder), next to the camera recording. */
  streamType: 'camera' | 'screen' | 'screen2' | 'screen3' | 'audio' | 'wav' | 'phone' | 'music';
  qualitySettings: RecordingQualitySettings;
  /** A segment's first media arrived (it now has an index). Fired before its first onSegmentChunk. */
  onSegmentStart: (segment: SegmentInfo) => void;
  /** The next few seconds of the open segment, in order. Journaling and uploading are the caller's job. */
  onSegmentChunk: (index: number, data: Blob) => void;
  /** Fired once per finished, non-empty segment, in index order, after its last chunk. */
  onSegment: (segment: RecordedSegment) => void;
  /** Fired exactly once, after the last onSegment, when the take is over. */
  onTakeEnd: (summary: TakeSummary) => void;
  /** The recorded stream died; the caller should offer a replacement via replaceStream(). */
  onStreamLost?: () => void;
  onError?: (error: Error) => void;
  /** Every chunk actually captured (bytes). Proof the take is really recording, for an honest status line. */
  onChunk?: (bytes: number) => void;
  recordingId?: string;
  /** First segment index: after a crash, the indices before it were used by the earlier run. */
  indexBase?: number;
  /**
   * When the take began, on this device's clock (ms since epoch). Someone who
   * joins or comes back (page refresh) after the take started records from a
   * later point; measuring segment starts from the take's start puts their
   * track in its real place on the timeline. Defaults to when this recorder starts.
   */
  takeOrigin?: number;
  /** Time the room spent paused between takeOrigin and this recorder starting (lib/recording/takePauses.ts). */
  pausedBeforeMs?: number;
  /** The room is paused right now: start without media and open the first segment on resume(). */
  startPaused?: boolean;
}

/** Why the current MediaRecorder is stopping: switch segments, pause the take, or end it. */
type Closing = 'rotate' | 'pause' | 'final' | null;

export class LocalRecorder {
  private readonly opts: RecorderOptions;
  private mediaRecorder: MediaRecorder | PcmRecorder | null = null;
  private stream: MediaStream;
  private waveformGenerator: StreamWaveformGenerator | null = null;
  /** The open segment: announced once its first chunk arrived; its bytes so far. */
  private segment: SegmentInfo | null = null;
  private segmentBytes = 0;
  private takeStartedAt = 0;
  /** Segment start offsets are measured from here (the take's start, never later than now). */
  private origin = 0;
  private segmentStartedAt = 0;
  private firstSegmentStarted = false;
  private nextIndex = 0;
  private interruptions = 0;
  /** Why the current MediaRecorder is stopping: switch segments, or end the take. */
  private closing: Closing = null;
  /** A stream to start the next segment on as soon as the current one flushes. */
  private pendingStream: MediaStream | null = null;
  /** Between segments: the old stream died and no replacement has arrived yet. */
  private waiting = false;
  private ended = false;
  private truncationReason: string | null = null;
  private stopResolve: (() => void) | null = null;
  /** The stop in progress: a second stop() (the host's click and the room's echo) waits on the same one. */
  private stopping: Promise<void> | null = null;
  private trackCleanup: (() => void) | null = null;
  /** Paused since (this device's clock), or null; pausedMs is the total of this recorder's finished pauses. */
  private pausedSince: number | null = null;
  private pausedMs = 0;

  constructor(options: RecorderOptions) {
    this.opts = options;
    this.stream = options.stream;
    this.nextIndex = options.indexBase ?? 0;
    // The lossless copy of the mic needs no second waveform.
    if (options.recordingId && options.streamType !== 'wav') this.startWaveform(options.stream);
  }

  private startWaveform(stream: MediaStream): void {
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) return;
    this.waveformGenerator = new StreamWaveformGenerator(10, 10000);
    this.waveformGenerator.start(new MediaStream([audioTrack])).catch((err) => {
      logger.error('[LocalRecorder] Waveform generator failed to start:', err);
      this.waveformGenerator = null;
    });
  }

  private getSupportedMimeType(kind: 'video' | 'audio'): string {
    if (kind === 'video') return pickVideoMime((t) => MediaRecorder.isTypeSupported(t));
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) ?? 'audio/webm';
  }

  /**
   * Options follow the actual stream, so a camera take that fell back to
   * mic-only records audio. The picture's bitrate follows what the camera
   * really gives (size and rate, lib/recording/qualityBudget.ts), so a 60 fps
   * camera gets 60 fps bits and a 1080p choice on a 720p webcam does not
   * waste them.
   */
  private getRecorderOptions(stream: MediaStream): MediaRecorderOptions {
    const { videoQuality, audioQuality, frameRate } = this.opts.qualitySettings;
    const audioBits = audioBitrate(audioQuality);
    if (stream.getVideoTracks().length === 0) {
      return { mimeType: this.getSupportedMimeType('audio'), audioBitsPerSecond: audioBits };
    }
    const mimeType = this.getSupportedMimeType('video');
    const chosen = { quality: isVideoQuality(videoQuality) ? videoQuality : '1080p', fps: asFrameRate(frameRate) } as const;
    const actual = stream.getVideoTracks()[0]?.getSettings?.();
    return { mimeType, videoBitsPerSecond: videoBitrate(recordedSetting(chosen, actual), codecOfMime(mimeType)), audioBitsPerSecond: audioBits };
  }

  async start(): Promise<void> {
    if (this.takeStartedAt) throw new Error('LocalRecorder.start called twice');
    this.takeStartedAt = Date.now();
    this.origin = Math.min(this.opts.takeOrigin ?? this.takeStartedAt, this.takeStartedAt);
    if (this.opts.startPaused) {
      // Joined while the room is paused: nothing is recorded until it resumes.
      this.firstSegmentStarted = true;
      this.pausedSince = this.takeStartedAt;
      return;
    }
    this.startSegment(this.stream);
  }

  private startSegment(input: MediaStream): void {
    const liveTracks = input.getTracks().filter((t) => t.readyState === 'live');
    if (liveTracks.length === 0) {
      if (this.nextIndex === 0 && !this.mediaRecorder) {
        throw new Error(`Cannot start recording: no active tracks in ${this.opts.streamType} stream`);
      }
      this.enterWaiting();
      return;
    }
    // Record only what is alive. A stream can carry a dead track next to a live
    // one (camera off, mic still on); handing that to MediaRecorder records a
    // frozen or empty video track.
    const stream = liveTracks.length === input.getTracks().length ? input : new MediaStream(liveTracks);
    this.stream = stream;
    this.waiting = false;
    this.segment = null;
    this.segmentBytes = 0;
    // The first segment starts with the take (one clock reading, so a fresh take is at offset 0 exactly).
    this.segmentStartedAt = this.firstSegmentStarted ? Date.now() : this.takeStartedAt;
    this.firstSegmentStarted = true;
    const recorder = this.opts.streamType === 'wav' ? new PcmRecorder(stream) : new MediaRecorder(stream, this.getRecorderOptions(stream));
    this.mediaRecorder = recorder;

    recorder.ondataavailable = (event: { data: Blob }) => {
      if (!event.data || event.data.size === 0) return;
      this.handleChunk(recorder, event.data);
    };
    recorder.onstop = () => this.handleSegmentStopped();
    recorder.onerror = (event: Event) => {
      const error = new Error(`MediaRecorder error: ${(event as ErrorEvent).message || 'Unknown'}`);
      logger.error('[LocalRecorder]', error);
      this.opts.onError?.(error);
    };
    this.watchTracks(stream, recorder);
    // A chunk every CHUNK_MS: journaled and uploaded as it comes, so a crash loses at most one.
    recorder.start(CHUNK_MS);
  }

  /** Hands one chunk on; the segment is announced (and takes its index) with its first chunk. */
  private handleChunk(recorder: MediaRecorder | PcmRecorder, data: Blob): void {
    if (!this.segment) {
      this.segment = {
        index: this.nextIndex,
        // On the take's active clock: paused stretches are not part of the take, so segments meet across a pause.
        startOffsetMs: segmentOffsetMs(this.segmentStartedAt, this.origin, (this.opts.pausedBeforeMs ?? 0) + this.pausedMs),
        mimeType: data.type || recorder.mimeType || this.getRecorderOptions(this.stream).mimeType || 'video/webm',
      };
      this.callSafely('onSegmentStart', () => this.opts.onSegmentStart({ ...(this.segment as SegmentInfo) }));
    }
    this.segmentBytes += data.size;
    this.opts.onChunk?.(data.size);
    const index = this.segment.index;
    this.callSafely('onSegmentChunk', () => this.opts.onSegmentChunk(index, data));
  }

  private callSafely(what: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      logger.error(`[LocalRecorder] ${what} threw`, err as Error);
    }
  }

  /** Any recorded track ending closes the segment; listeners are per-segment so a stale one can't fire twice. */
  private watchTracks(stream: MediaStream, recorder: MediaRecorder | PcmRecorder): void {
    this.trackCleanup?.();
    const onEnded = () => this.handleTrackEnded(recorder);
    const tracks = stream.getTracks();
    tracks.forEach((t) => t.addEventListener('ended', onEnded));
    this.trackCleanup = () => tracks.forEach((t) => t.removeEventListener('ended', onEnded));
  }

  private handleTrackEnded(recorder: MediaRecorder | PcmRecorder): void {
    if (recorder !== this.mediaRecorder || recorder.state === 'inactive' || this.closing) return;
    this.interruptions++;
    logger.warn('[LocalRecorder] recorded track ended mid-take — closing segment, waiting for a replacement', {
      streamType: this.opts.streamType, recordingId: this.opts.recordingId, segment: this.nextIndex,
    });
    this.closing = 'rotate';
    recorder.stop();
    this.opts.onStreamLost?.();
  }

  private handleSegmentStopped(): void {
    this.trackCleanup?.();
    this.trackCleanup = null;
    const durationMs = Date.now() - this.segmentStartedAt;
    const segment = this.segment;
    if (segment && this.segmentBytes > 0) {
      this.nextIndex = segment.index + 1;
      const bytes = this.segmentBytes;
      this.callSafely('onSegment', () => this.opts.onSegment({ ...segment, durationMs, bytes }));
    }
    this.segment = null;
    this.segmentBytes = 0;

    const closing = this.closing;
    this.closing = null;
    this.mediaRecorder = null;
    if (closing === 'final') {
      this.finishTake(false);
    } else if (closing === 'pause') {
      // Paused: resume() opens the next segment on the newest stream.
      if (this.pendingStream) this.stream = this.pendingStream;
      this.pendingStream = null;
    } else if (this.pendingStream) {
      const next = this.pendingStream;
      this.pendingStream = null;
      this.startSegmentSafely(next);
    } else {
      this.enterWaiting();
    }
  }

  /**
   * Opening a later segment runs from event handlers, where a throw would be
   * swallowed and leave the take stuck. Report it and keep waiting instead, so
   * the next replacement can still resume the take.
   */
  private startSegmentSafely(stream: MediaStream): void {
    try {
      this.startSegment(stream);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      logger.error('[LocalRecorder] could not open the next segment', error);
      this.mediaRecorder = null;
      this.enterWaiting();
      this.opts.onError?.(error);
    }
  }

  private enterWaiting(): void {
    this.waiting = true;
    this.truncationReason = `The ${this.opts.streamType} stream was lost and has not come back`;
  }

  private finishTake(truncated: boolean): void {
    if (this.ended) return;
    this.ended = true;
    this.stopWaveform();
    const summary: TakeSummary = { segmentCount: this.nextIndex, truncated, interruptions: this.interruptions };
    if (!truncated) this.truncationReason = null;
    try {
      this.opts.onTakeEnd(summary);
    } finally {
      this.stopResolve?.();
      this.stopResolve = null;
    }
  }

  /**
   * Continue the take on a new stream. Safe to call at any time: while waiting
   * it opens the next segment; while recording a DIFFERENT stream it rotates;
   * the same live tracks are a no-op (LiveKit rebuilds wrapper streams freely).
   */
  replaceStream(newStream: MediaStream): void {
    if (this.ended || !this.takeStartedAt) return;
    if (!newStream.getTracks().some((t) => t.readyState === 'live')) return;
    // Paused: remember it; the take continues on it when the room resumes.
    if (this.pausedSince !== null) {
      if (this.closing === 'pause') this.pendingStream = newStream;
      else this.stream = newStream;
      return;
    }
    if (this.waiting) {
      this.startSegmentSafely(newStream);
      return;
    }
    // A segment that is already closing (a track ended) needs a next stream even
    // when it holds the same live tracks: the camera went off and the mic is
    // what's left, so the take continues on the mic alone.
    if (this.closing) {
      if (this.closing === 'rotate') this.pendingStream = newStream;
      return;
    }
    // A track that died without an 'ended' event (LiveKit stops the camera
    // track on mute, and track.stop() fires none) leaves a dead track in the
    // recorded stream: rotate onto what is still live instead of ignoring it.
    const lostTrack = this.stream.getTracks().some((t) => t.readyState !== 'live');
    if (sameLiveTracks(this.stream, newStream) && !lostTrack) return;
    const recorder = this.mediaRecorder;
    if (!recorder || recorder.state === 'inactive') return;
    if (lostTrack) this.interruptions++;
    this.pendingStream = newStream;
    this.closing = 'rotate';
    recorder.stop();
  }

  /** Ends the take. Resolves after the final segment has been handed to onSegment and onTakeEnd has fired. */
  async stop(): Promise<void> {
    if (this.ended || !this.takeStartedAt) return;
    if (this.stopping) return this.stopping;
    const done = new Promise<void>((resolve) => { this.stopResolve = resolve; });
    this.stopping = done;
    this.pendingStream = null;
    const recorder = this.mediaRecorder;
    // Ending while paused: the segment before the pause is the last one, and nothing is missing.
    if (this.closing === 'pause') { this.closing = 'final'; return done; }
    if (this.pausedSince !== null && !this.closing) { this.finishTake(false); return done; }
    if (this.waiting || !recorder || recorder.state === 'inactive') {
      // Mid-rotation with no live recorder: the last segment is already out.
      if (this.closing === 'rotate') { this.closing = 'final'; return done; }
      this.finishTake(this.waiting);
      return done;
    }
    this.closing = 'final';
    recorder.stop();
    return done;
  }

  /**
   * The room paused the take: close the open segment (the pause becomes a
   * segment boundary) and capture nothing until resume(). MediaRecorder's own
   * pause() is not used: the segment's duration would then include the pause,
   * and the take's timeline would no longer match the media.
   */
  pause(at = Date.now()): void {
    if (this.ended || !this.takeStartedAt || this.pausedSince !== null) return;
    this.pausedSince = at;
    // Lost stream while paused is not a loss: nothing would be recorded anyway.
    this.waiting = false;
    const recorder = this.mediaRecorder;
    if (this.closing === 'rotate') { this.closing = 'pause'; return; }
    if (!recorder || recorder.state === 'inactive' || this.closing) return;
    this.closing = 'pause';
    recorder.stop();
  }

  /** The room resumed: the next segment starts now, right after the last one on the take's timeline. */
  resume(at = Date.now()): void {
    if (this.ended || this.pausedSince === null) return;
    this.pausedMs += Math.max(0, at - this.pausedSince);
    this.pausedSince = null;
    if (this.closing === 'pause') {
      // The paused segment is still flushing: open the next one as soon as it has.
      this.closing = 'rotate';
      this.pendingStream = this.pendingStream ?? this.stream;
      return;
    }
    this.startSegmentSafely(this.stream);
  }

  isPaused(): boolean {
    return this.pausedSince !== null && !this.ended;
  }

  getState(): RecordingState {
    if (this.ended || !this.takeStartedAt) return 'inactive';
    // Between segments the take is still running, just without media.
    return this.pausedSince !== null ? 'paused' : 'recording';
  }

  /** True while the recorded stream is lost and no replacement has started a new segment. */
  isWaitingForStream(): boolean {
    return this.waiting && !this.ended && this.pausedSince === null;
  }

  getWaveformGenerator(): StreamWaveformGenerator | null {
    return this.waveformGenerator;
  }

  getTruncationReason(): string | null {
    return this.truncationReason;
  }

  private stopWaveform(): void {
    if (!this.waveformGenerator) return;
    this.waveformGenerator.stop();
    this.waveformGenerator.destroy();
    this.waveformGenerator = null;
  }

  /** Hard teardown with no final segment. Use stop() to keep footage. */
  destroy(): void {
    this.ended = true;
    this.trackCleanup?.();
    this.trackCleanup = null;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.onstop = null;
      this.mediaRecorder.stop();
    }
    this.mediaRecorder = null;
    this.stopWaveform();
    this.stopResolve?.();
    this.stopResolve = null;
  }
}

/** Same set of live tracks = same media, even if LiveKit handed us a new MediaStream wrapper. */
export function sameLiveTracks(a: MediaStream, b: MediaStream): boolean {
  const ids = (s: MediaStream) => s.getTracks().filter((t) => t.readyState === 'live').map((t) => t.id).sort().join('|');
  return ids(a) === ids(b);
}
