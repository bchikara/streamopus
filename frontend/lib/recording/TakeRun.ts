'use client';

import { LocalRecorder, type RecordedSegment, type SegmentInfo, type TakeSummary } from './LocalRecorder';
import { planResume, takeJournal } from './takeJournal';
import { openSegmentUpload, resumeSegmentUpload, type SegmentContext } from './segmentUploads';
import { declareTake, waitForAssembly, type AssemblyResult, type LostMap, type LostSegment, type Outcome, type TakeGap } from './takeDeclare';
import { watchStorage, type StoragePressure } from './storageGuard';
import { watchRecorderLoad, type LoadWatch } from './recorderLoadWatch';
import { pushBacklog, uploadFallingBehind, type BacklogSample } from './qualityBudget';
import { browserUploadLink, type UploadLink } from '@/lib/upload/uploadLink';
import type { StreamingSegmentUpload } from '@/lib/upload/streamingSegment';
import { logger } from '@/lib/logger';
import type { StreamType } from '@/types/recording';
import type { OrchestratorStartOptions, PerStreamProgress } from './RecordingOrchestrator';

/**
 * One take, from Record to "saved" (S-1). Each take owns its recorders,
 * uploads and outcome, so starting the next take while this one is still
 * uploading can never mix the two up: this take still declares itself under
 * its own id and settles on its own.
 *
 * Each segment uploads WHILE it records (lib/recording/segmentUploads.ts):
 * the network dropping never stops the recorder, the chunks wait in the crash
 * journal and go up when the network is back. A segment that cannot be
 * uploaded at all is declared lost, so the server fills the gap and says so
 * rather than the whole stream failing. The take counts as saved only when
 * the server reports the stitched tracks exist (polled after the 202).
 */

interface SegmentUpload {
  info: SegmentInfo;
  upload: StreamingSegmentUpload;
  journalKey: string;
  /** Known once the recorder closed the segment (or from the journal after a crash). */
  durationMs: number | null;
}

interface ActiveStream {
  /** Null for a stream only recovered from the crash journal (nothing is recording it now). */
  recorder: LocalRecorder | null;
  progress: PerStreamProgress;
  segments: Map<number, SegmentUpload>;
  /** Set by onTakeEnd: the recorder will produce no more segments. */
  summary: TakeSummary | null;
  /** The recorder never started; this stream is failed whatever the take's outcome. */
  startFailed: boolean;
  /** Last upload sample, for a speed estimate. */
  sample: { bytes: number; at: number };
  /** Bytes recorded but not yet uploaded, over the last minute (is the connection keeping up?). */
  backlog: BacklogSample[];
  /** Camera only: steps the camera down if the recorder falls behind. */
  load?: LoadWatch;
}

export interface TakeHooks {
  onChange: () => void;
  onSettled: (run: TakeRun) => void;
}

const segmentStatus = (s: SegmentUpload) => s.upload.status;

export class TakeRun {
  readonly options: OrchestratorStartOptions;
  private readonly hooks: TakeHooks;
  private active: Map<StreamType, ActiveStream> = new Map();
  private takeStartedAt = 0;
  /** When this device's first recorder of the take started (0 until then). */
  private firstRecorderAt = 0;
  private outcome: Outcome | null = null;
  /** Per stream, once the take is declared: was it part of what the server assembled? */
  private declared = new Set<StreamType>();
  private completing = false;
  private aborted = false;
  private latestStreams: Partial<Record<StreamType, MediaStream>>;
  private readonly link: UploadLink = browserUploadLink();
  private storage: StoragePressure = 'ok';
  private readonly cleanups: Array<() => void> = [];
  /** The room has this take paused (lib/recording/takePauses.ts). */
  private paused: boolean;

  constructor(options: OrchestratorStartOptions, hooks: TakeHooks) {
    this.options = options;
    this.hooks = hooks;
    this.paused = Boolean(options.startPaused);
    this.latestStreams = withLossless({ ...options.streams }, options.qualitySettings.audioQuality);
  }

  get id(): string { return this.options.recordingId; }

  /** When the first recorder started on this device's clock; null before any did. */
  get recordingSince(): number | null { return this.firstRecorderAt || null; }

  async start(): Promise<void> {
    this.takeStartedAt = Math.min(this.options.takeOrigin ?? Date.now(), Date.now());
    this.cleanups.push(this.link.onChange(() => this.refreshAll()));
    this.cleanups.push(watchStorage((p) => { this.storage = p; this.refreshAll(); }));
    // After a crash or refresh: what this take left in the journal, and where each stream's numbering continues.
    const plan = planResume(await takeJournal.segmentsOf(this.id, this.options.participantId));
    const entries = Object.entries(withLossless({ ...this.options.streams }, this.options.qualitySettings.audioQuality)) as [StreamType, MediaStream | undefined][];
    for (const [streamType, stream] of entries) {
      if (stream) await this.startStream(streamType, stream, plan[streamType]?.next ?? 0);
    }
    await this.adoptRecovered(plan);
  }

  private context(streamType: StreamType, entry: ActiveStream): SegmentContext {
    return {
      take: this.options, streamType, link: this.link,
      storageFull: () => this.storage === 'full',
      onChange: () => this.refresh(entry),
    };
  }

  private newEntry(streamType: StreamType, recorder: LocalRecorder | null, status: PerStreamProgress['status']): ActiveStream {
    const o = this.options;
    const progress: PerStreamProgress = { streamType, participantId: o.participantId, recordingId: o.recordingId, percent: 0, uploadedBytes: 0, totalBytes: 0, speed: 0, status, paused: this.paused };
    return { recorder, progress, segments: new Map(), summary: null, startFailed: false, sample: { bytes: 0, at: Date.now() }, backlog: [] };
  }

  /** Continues what an earlier run of this take recorded but never sent, under its original numbers. */
  private async adoptRecovered(plan: ReturnType<typeof planResume>): Promise<void> {
    for (const [streamType, p] of Object.entries(plan) as [StreamType, NonNullable<(typeof plan)[StreamType]>][]) {
      let entry = this.active.get(streamType);
      if (!entry) {
        entry = this.newEntry(streamType, null, 'uploading');
        entry.summary = { segmentCount: p.next, truncated: false, interruptions: 0 };
        this.active.set(streamType, entry);
      }
      for (const seg of p.pending) {
        logger.info('[TakeRun] continuing a segment recovered after a crash', { streamType, index: seg.index, bytes: seg.bytes, partsDone: seg.partsDone, take: this.id });
        const upload = await resumeSegmentUpload(this.context(streamType, entry), seg);
        const info = { index: seg.index, startOffsetMs: seg.startOffsetMs, mimeType: seg.mimeType };
        this.track(entry, { info, upload, journalKey: seg.key, durationMs: Math.max(0, seg.lastChunkAt - seg.startedAt) });
      }
      this.refresh(entry);
    }
    void this.maybeCompleteTake();
  }

  private async startStream(streamType: StreamType, stream: MediaStream, indexBase = 0): Promise<void> {
    const o = this.options;
    const entry = this.newEntry(streamType, null, 'recording');
    const progress = entry.progress;
    if (streamType === 'camera') this.watchLoad(entry, stream);
    entry.recorder = new LocalRecorder({
      stream, participantId: o.participantId, streamType, qualitySettings: o.qualitySettings, recordingId: o.recordingId,
      // A take started elsewhere (the host's, joined, resumed) has an origin: the take's start on this device's clock.
      // A take this device starts itself has none: it starts at its first segment.
      takeOrigin: o.takeOrigin !== undefined ? this.takeStartedAt : undefined,
      indexBase,
      pausedBeforeMs: o.pausedBeforeMs,
      startPaused: this.paused,
      onSegmentStart: (info) => this.track(entry, { info, ...openSegmentUpload(this.context(streamType, entry), info), durationMs: null }),
      onSegmentChunk: (index, data) => entry.segments.get(index)?.upload.push(data),
      onSegment: (segment) => this.endSegment(entry, segment),
      onTakeEnd: (summary) => this.handleTakeEnd(streamType, entry, summary),
      onStreamLost: () => this.offerReplacement(streamType, entry),
      onError: (error) => { progress.error = error.message; this.hooks.onChange(); },
      onChunk: (bytes) => { entry.load?.chunk(); progress.capturedBytes = (progress.capturedBytes ?? 0) + bytes; progress.lastCaptureAt = Date.now(); this.refresh(entry); },
    });
    this.active.set(streamType, entry);
    try {
      if (!this.firstRecorderAt) this.firstRecorderAt = Date.now();
      await entry.recorder?.start();
    } catch (error) {
      progress.status = 'failed';
      progress.error = error instanceof Error ? error.message : String(error);
      entry.startFailed = true;
      entry.summary = { segmentCount: 0, truncated: false, interruptions: 0 };
      this.hooks.onChange();
      throw error;
    }
    this.hooks.onChange();
  }

  /** The recorded camera, watched for a recorder that cannot keep up (lib/recording/recorderLoadWatch.ts). */
  private watchLoad(entry: ActiveStream, stream: MediaStream): void {
    const load = watchRecorderLoad(stream, this.options.qualitySettings, (line) => { entry.progress.qualityNote = line; this.refresh(entry); });
    entry.load = load;
    this.cleanups.push(() => load.stop());
  }

  /** Registers a segment's upload and settles the take once it is done. */
  private track(entry: ActiveStream, segment: SegmentUpload): void {
    entry.segments.set(segment.info.index, segment);
    void segment.upload.done.then((status) => {
      if (status === 'completed') void takeJournal.markUploaded(segment.journalKey);
      else logger.error('[TakeRun] segment could not be uploaded; it will be declared lost', { stream: entry.progress.streamType, index: segment.info.index, error: segment.upload.error });
      this.refresh(entry);
      void this.maybeCompleteTake();
    });
    this.refresh(entry);
  }

  private endSegment(entry: ActiveStream, segment: RecordedSegment): void {
    const s = entry.segments.get(segment.index);
    if (!s) return;
    s.durationMs = segment.durationMs;
    s.upload.end();
  }

  private handleTakeEnd(streamType: StreamType, entry: ActiveStream, summary: TakeSummary): void {
    entry.summary = summary;
    entry.load?.stop();
    entry.progress.interruptions = summary.interruptions;
    if (summary.truncated) {
      entry.progress.truncated = true;
      logger.warn('[TakeRun] take ended while media was lost', { streamType, recordingId: this.id, reason: entry.recorder?.getTruncationReason() });
    }
    this.refresh(entry);
    void this.maybeCompleteTake();
  }

  /** Stream lost: if a live replacement is already known, resume on it immediately. */
  private offerReplacement(streamType: StreamType, entry: ActiveStream): void {
    const candidate = candidateFor(streamType, this.latestStreams);
    if (candidate) entry.recorder?.replaceStream(candidate);
  }

  /** The current local streams; a recorder whose stream died resumes on the replacement. */
  updateStreams(input: Partial<Record<StreamType, MediaStream>>): void {
    const streams = withLossless({ ...input }, this.options.qualitySettings.audioQuality);
    this.latestStreams = streams;
    this.active.forEach((entry, streamType) => {
      if (entry.summary) return;
      const candidate = candidateFor(streamType, streams);
      if (candidate) entry.recorder?.replaceStream(candidate);
    });
  }

  /** The room paused the take: every recorder closes its segment and captures nothing until resume(). */
  pause(at = Date.now()): void {
    if (this.paused) return;
    this.paused = true;
    this.active.forEach((entry) => { entry.recorder?.pause(at); entry.load?.reset(); entry.backlog = []; entry.progress.paused = true; });
    this.hooks.onChange();
  }

  /** The room resumed: every recorder opens its next segment, right after the last on the take's timeline. */
  resume(at = Date.now()): void {
    if (!this.paused) return;
    this.paused = false;
    this.active.forEach((entry) => { entry.recorder?.resume(at); entry.load?.reset(); entry.progress.paused = false; });
    this.hooks.onChange();
  }

  isPaused(): boolean { return this.paused; }

  async stop(): Promise<void> {
    await Promise.all(Array.from(this.active.values()).map(({ recorder }) =>
      recorder?.stop().catch((err) => logger.error('[TakeRun] recorder stop failed', err))));
  }

  abort(): void {
    this.aborted = true;
    this.active.forEach(({ recorder, segments }) => {
      try { recorder?.destroy(); } catch (err) { logger.debug('[TakeRun] destroy failed', { err: String(err) }); }
      segments.forEach((s) => s.upload.abort());
    });
    this.active.clear();
    this.release();
  }

  private release(): void {
    this.cleanups.splice(0).forEach((fn) => fn());
  }

  private allSettled(): boolean {
    return Array.from(this.active.values()).every((entry) =>
      entry.summary !== null && Array.from(entry.segments.values()).every((s) => segmentStatus(s) !== 'uploading'));
  }

  /** What to declare: per stream its segment count, and the segments that never made it. */
  private declaration(): { streams: Partial<Record<StreamType, number>>; lost: LostMap; failed: number } {
    const streams: Partial<Record<StreamType, number>> = {};
    const lost: LostMap = {};
    let failedTotal = 0;
    this.active.forEach((entry, streamType) => {
      const count = entry.summary?.segmentCount ?? 0;
      const failed = Array.from(entry.segments.values()).filter((s) => segmentStatus(s) === 'failed');
      failedTotal += failed.length;
      // Every segment lost: nothing of this stream to put together.
      if (entry.startFailed || count === 0 || failed.length >= count) return;
      streams[streamType] = count;
      if (failed.length) lost[streamType] = failed.map((s) => this.lostSegment(s));
    });
    return { streams, lost, failed: failedTotal };
  }

  private lostSegment(s: SegmentUpload): LostSegment {
    return { index: s.info.index, startMs: Math.max(0, Math.round(s.info.startOffsetMs)), durationMs: Math.max(0, Math.round(s.durationMs ?? 0)) };
  }

  /** Once every recorder has ended and every upload settled, declare the take. */
  private async maybeCompleteTake(): Promise<void> {
    if (this.aborted || this.completing || this.outcome || !this.allSettled()) return;
    this.completing = true;
    const { streams, lost, failed } = this.declaration();
    if (Object.keys(streams).length === 0) {
      this.outcome = { ok: false, error: failed ? `${failed} segment upload(s) failed` : 'Nothing was recorded' };
    } else {
      (Object.keys(streams) as StreamType[]).forEach((s) => this.declared.add(s));
      const accepted = await declareTake({
        takeId: this.id, streams, lost, name: this.options.title || 'Recording', startedAt: this.takeStartedAt, link: this.link,
        describe: (stream, index) => {
          const s = this.active.get(stream)?.segments.get(index);
          return s ? this.lostSegment(s) : { index, startMs: 0, durationMs: 0 };
        },
        aborted: () => this.aborted,
      });
      const assembled: AssemblyResult = accepted.ok ? await waitForAssembly(this.id, () => this.aborted) : accepted;
      this.applyGaps(assembled.gaps ?? []);
      this.outcome = assembled;
    }
    this.completing = false;
    if (this.aborted) return;
    // Saved: the crash journal for this take is no longer needed. Kept on failure, so a later visit can retry.
    if (this.outcome.ok) void takeJournal.dropTake(this.id, this.options.participantId);
    this.release();
    this.active.forEach((entry) => this.refresh(entry, false));
    this.hooks.onSettled(this);
  }

  /** The server filled lost stretches: those streams are saved but not whole. */
  private applyGaps(gaps: TakeGap[]): void {
    gaps.forEach((g) => {
      const entry = this.active.get(g.stream);
      if (!entry) return;
      entry.progress.truncated = true;
      entry.progress.gaps = [...(entry.progress.gaps ?? []), { fromSec: g.fromSec, toSec: g.toSec }];
    });
  }

  private refreshAll(): void {
    this.active.forEach((entry) => this.refresh(entry, false));
    this.hooks.onChange();
  }

  /** Recompute one stream's progress from its segments and the take outcome. */
  private refresh(entry: ActiveStream, emit = true): void {
    const p = entry.progress;
    const uploads = Array.from(entry.segments.values());
    p.totalBytes = uploads.reduce((n, s) => n + s.upload.recordedBytes, 0);
    p.uploadedBytes = uploads.reduce((n, s) => n + s.upload.uploadedBytes, 0);
    p.speed = this.speed(entry, p.uploadedBytes);
    p.percent = p.totalBytes > 0 ? Math.min(100, Math.round((p.uploadedBytes / p.totalBytes) * 100)) : 0;
    p.status = this.statusOf(entry, uploads);
    const unfinished = p.status === 'recording' || p.status === 'uploading';
    p.offline = unfinished && this.link.state() === 'offline';
    p.storageLow = unfinished && this.storage !== 'ok';
    p.uploadBehind = this.uploadBehind(entry);
    if (emit) this.hooks.onChange();
  }

  /** Recording, online, and the pile waiting to upload keeps growing: the connection is slower than the recording. */
  private uploadBehind(entry: ActiveStream): boolean {
    const p = entry.progress;
    if (p.status !== 'recording' || p.offline || p.paused) { entry.backlog = []; return false; }
    entry.backlog = pushBacklog(entry.backlog, { at: Date.now(), bytes: Math.max(0, p.totalBytes - p.uploadedBytes) });
    return uploadFallingBehind(entry.backlog);
  }

  private statusOf(entry: ActiveStream, uploads: SegmentUpload[]): PerStreamProgress['status'] {
    const p = entry.progress;
    if (entry.startFailed) return 'failed';
    if (!entry.summary) return 'recording';
    if (uploads.some((s) => segmentStatus(s) === 'uploading') || !this.outcome) return 'uploading';
    const ok = this.outcome.ok && this.declared.has(p.streamType);
    if (!ok) {
      p.error = this.outcome.error ?? uploads.find((s) => segmentStatus(s) === 'failed')?.upload.error ?? undefined;
      return 'failed';
    }
    p.percent = 100;
    return 'completed';
  }

  /** Bytes per second since the last sample that moved. */
  private speed(entry: ActiveStream, uploaded: number): number {
    const now = Date.now();
    const { bytes, at } = entry.sample;
    if (uploaded === bytes) return now - at > 10_000 ? 0 : entry.progress.speed;
    const seconds = Math.max(0.5, (now - at) / 1000);
    entry.sample = { bytes: uploaded, at: now };
    return Math.max(0, (uploaded - bytes) / seconds);
  }

  snapshot(): PerStreamProgress[] {
    return Array.from(this.active.values()).map((a) => ({ ...a.progress }));
  }
}

/**
 * A camera take keeps going on the mic while the camera is off; the stitcher
 * fills the gap with black. The camera stream only counts while its VIDEO is
 * live: after the camera turns off it still holds the live mic track, and
 * picking it would restart "video" recording on a dead video track.
 */
/**
 * With lossless audio chosen, the person's mic is recorded a second time as
 * WAV ('wav' stream), from the same live mic track the camera or audio
 * recording uses, so callers never have to know about it.
 */
function withLossless(streams: Partial<Record<StreamType, MediaStream>>, audioQuality: string): Partial<Record<StreamType, MediaStream>> {
  if (audioQuality !== 'wav') return streams;
  const mic = [streams.camera, streams.audio].flatMap((s) => s?.getAudioTracks() ?? []).find((t) => t.readyState === 'live');
  if (mic) streams.wav = new MediaStream([mic]);
  return streams;
}

function candidateFor(streamType: StreamType, streams: Partial<Record<StreamType, MediaStream>>): MediaStream | null {
  const isLive = (t: MediaStreamTrack) => t.readyState === 'live';
  const hasLive = (s?: MediaStream) => !!s && s.getTracks().some(isLive);
  if (streamType === 'camera') {
    if (streams.camera && streams.camera.getVideoTracks().some(isLive)) return streams.camera;
    return hasLive(streams.audio) ? streams.audio! : null;
  }
  const s = streams[streamType];
  return hasLive(s) ? s! : null;
}
