import { logger } from '@/lib/logger';
import type { RecordingQualitySettings } from '@/types/recording';
import { StreamWaveformGenerator } from './StreamWaveformGenerator';
import { segmentKey, takeJournal } from './takeJournal';
import { PcmRecorder } from './PcmRecorder';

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
  // Opus tops out at 510 kbps; asking for more was silently capped.
  lossless: 510_000,
  // Lossless WAV is a separate 'wav' stream (PcmRecorder); the camera's own sound stays at the Opus maximum.
  wav: 510_000,
};

/**
 * One continuous stretch of recorded media. A take is one or more segments:
 * a new one starts whenever the recorded stream dies and a replacement arrives
 * (LiveKit republish, device switch, camera toggled off). The server stitches
 * them back into one track. See docs/STUDIO_FUNCTIONAL_GAPS.md S-1.
 */
export interface RecordedSegment {
  blob: Blob;
  /** 0-based and contiguous: empty segments are dropped without using an index. */
  index: number;
  /** Start of this segment, ms from the start of the take. */
  startOffsetMs: number;
  durationMs: number;
  /** The segment's crash-survival record (lib/recording/takeJournal.ts), cleared once uploaded. */
  journalKey?: string;
}

/** Keep each segment's chunks in IndexedDB as they are recorded, so a crash or refresh loses at most one chunk. */
export interface JournalTarget {
  takeId: string;
  participantId: string;
  projectId: string;
  sessionId: string;
  title?: string;
}

/** How often a chunk is written while recording (the most a crash can lose). */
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
  streamType: 'camera' | 'screen' | 'audio' | 'wav';
  qualitySettings: RecordingQualitySettings;
  /** Fired once per finished segment, in index order. Upload is the caller's job. */
  onSegment: (segment: RecordedSegment) => void;
  /** Fired exactly once, after the last onSegment, when the take is over. */
  onTakeEnd: (summary: TakeSummary) => void;
  /** The recorded stream died; the caller should offer a replacement via replaceStream(). */
  onStreamLost?: () => void;
  onError?: (error: Error) => void;
  /** Every chunk actually captured (bytes). Proof the take is really recording, for an honest status line. */
  onChunk?: (bytes: number) => void;
  recordingId?: string;
  /** Crash survival: write chunks to the journal as they are recorded. */
  journal?: JournalTarget;
  /** First segment index: after a crash, the indices before it were used by the earlier run. */
  indexBase?: number;
  /**
   * When the take began, on this device's clock (ms since epoch). Someone who
   * joins or comes back (page refresh) after the take started records from a
   * later point; measuring segment starts from the take's start puts their
   * track in its real place on the timeline. Defaults to when this recorder starts.
   */
  takeOrigin?: number;
}

type Closing = 'rotate' | 'final' | null;

export class LocalRecorder {
  private readonly opts: RecorderOptions;
  private mediaRecorder: MediaRecorder | PcmRecorder | null = null;
  private stream: MediaStream;
  private waveformGenerator: StreamWaveformGenerator | null = null;
  private chunks: Blob[] = [];
  private takeStartedAt = 0;
  /** Segment start offsets are measured from here (the take's start, never later than now). */
  private origin = 0;
  private segmentStartedAt = 0;
  private firstSegmentStarted = false;
  private nextIndex = 0;
  private journalKey: string | undefined;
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
    const candidates = kind === 'video'
      ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
      : ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) ?? (kind === 'video' ? 'video/webm' : 'audio/webm');
  }

  /** Options follow the actual stream, so a camera take that fell back to mic-only records audio. */
  private getRecorderOptions(stream: MediaStream): MediaRecorderOptions {
    const { videoQuality, audioQuality } = this.opts.qualitySettings;
    const audioBits = (AUDIO_QUALITY_BITRATES as Record<string, number>)[audioQuality];
    if (stream.getVideoTracks().length === 0) {
      return { mimeType: this.getSupportedMimeType('audio'), audioBitsPerSecond: audioBits };
    }
    return {
      mimeType: this.getSupportedMimeType('video'),
      videoBitsPerSecond: (VIDEO_QUALITY_BITRATES as Record<string, number>)[videoQuality],
      audioBitsPerSecond: audioBits,
    };
  }

  async start(): Promise<void> {
    if (this.takeStartedAt) throw new Error('LocalRecorder.start called twice');
    this.takeStartedAt = Date.now();
    this.origin = Math.min(this.opts.takeOrigin ?? this.takeStartedAt, this.takeStartedAt);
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
    this.chunks = [];
    // The first segment starts with the take (one clock reading, so a fresh take is at offset 0 exactly).
    this.segmentStartedAt = this.firstSegmentStarted ? Date.now() : this.takeStartedAt;
    this.firstSegmentStarted = true;
    const recorder = this.opts.streamType === 'wav' ? new PcmRecorder(stream) : new MediaRecorder(stream, this.getRecorderOptions(stream));
    this.mediaRecorder = recorder;

    const journalKey = this.openJournalSegment(recorder);
    let seq = 0;
    recorder.ondataavailable = (event: { data: Blob }) => {
      if (!event.data || event.data.size === 0) return;
      this.chunks.push(event.data);
      this.opts.onChunk?.(event.data.size);
      if (journalKey) void takeJournal.appendChunk(journalKey, seq++, event.data);
    };
    recorder.onstop = () => this.handleSegmentStopped(recorder);
    recorder.onerror = (event: Event) => {
      const error = new Error(`MediaRecorder error: ${(event as ErrorEvent).message || 'Unknown'}`);
      logger.error('[LocalRecorder]', error);
      this.opts.onError?.(error);
    };
    this.watchTracks(stream, recorder);
    // With a journal, chunks every CHUNK_MS are written as they come, so a crash loses at most one.
    if (journalKey) recorder.start(CHUNK_MS); else recorder.start();
    this.journalKey = journalKey;
  }

  /** The segment's journal record (index is provisional: an empty segment is reused under the same key). */
  private openJournalSegment(recorder: MediaRecorder | PcmRecorder): string | undefined {
    const j = this.opts.journal;
    if (!j) return undefined;
    const key = segmentKey(j.takeId, j.participantId, this.opts.streamType, this.nextIndex);
    const now = Date.now();
    void takeJournal.openSegment({
      key, takeId: j.takeId, participantId: j.participantId, projectId: j.projectId, sessionId: j.sessionId, title: j.title,
      stream: this.opts.streamType, index: this.nextIndex, startOffsetMs: this.segmentStartedAt - this.origin,
      mimeType: recorder.mimeType || this.getRecorderOptions(this.stream).mimeType || 'video/webm',
      startedAt: now, lastChunkAt: now, uploaded: false,
    });
    return key;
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

  private handleSegmentStopped(recorder: MediaRecorder | PcmRecorder): void {
    this.trackCleanup?.();
    this.trackCleanup = null;
    const durationMs = Date.now() - this.segmentStartedAt;
    const blob = new Blob(this.chunks, { type: this.chunks[0]?.type || recorder.mimeType || 'video/webm' });
    this.chunks = [];
    if (blob.size > 0) {
      const segment = { blob, index: this.nextIndex++, startOffsetMs: this.segmentStartedAt - this.origin, durationMs, journalKey: this.journalKey };
      try {
        this.opts.onSegment(segment);
      } catch (err) {
        logger.error('[LocalRecorder] onSegment threw', err as Error);
      }
    }

    const closing = this.closing;
    this.closing = null;
    this.mediaRecorder = null;
    if (closing === 'final') {
      this.finishTake(false);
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

  pause(): void {
    if (this.mediaRecorder?.state === 'recording') this.mediaRecorder.pause();
  }

  resume(): void {
    if (this.mediaRecorder?.state === 'paused') this.mediaRecorder.resume();
  }

  getState(): RecordingState {
    if (this.ended || !this.takeStartedAt) return 'inactive';
    // Between segments the take is still running, just without media.
    return this.mediaRecorder?.state === 'paused' ? 'paused' : 'recording';
  }

  /** True while the recorded stream is lost and no replacement has started a new segment. */
  isWaitingForStream(): boolean {
    return this.waiting && !this.ended;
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
