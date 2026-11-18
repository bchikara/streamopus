'use client';

import { LocalRecorder, type RecordedSegment, type TakeSummary } from './LocalRecorder';
import { planResume, takeJournal } from './takeJournal';
import { RecordingUploadWorker, recordingApiOrigin } from '@/lib/upload/RecordingUploadWorker';
import { logger } from '@/lib/logger';
import type { StreamType } from '@/types/recording';
import type { OrchestratorStartOptions, PerStreamProgress } from './RecordingOrchestrator';

/**
 * One take, from Record to "saved" (S-1). Each take owns its recorders,
 * uploads and outcome, so starting the next take while this one is still
 * uploading can never mix the two up: this take still declares itself under
 * its own id and settles on its own.
 *
 * A segment that fails to upload is retried with its blob. If it still fails,
 * only THAT stream is lost: the other streams are declared and assembled. The
 * take counts as saved only when the server reports the stitched tracks exist
 * (it is polled after the 202), so a failed assembly reaches the user.
 */

interface SegmentUpload {
  totalBytes: number;
  uploadedBytes: number;
  speed: number;
  status: 'uploading' | 'completed' | 'failed';
  error?: string;
  attempts: number;
  blob: Blob | null;
  worker: RecordingUploadWorker | null;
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
}

type Outcome = { ok: boolean; error?: string };

/** Server responses that mean "the take is accepted". */
const TAKE_ACCEPTED = new Set([200, 202]);
const TAKE_COMPLETE_ATTEMPTS = 3;
const UPLOAD_ATTEMPTS = 3;
const UPLOAD_RETRY_MS = 2000;
const POLL_MS = 4000;
/** Assembly runs up to 3 attempts of 30 min each on the server; past this, stop waiting and say so. */
const POLL_LIMIT_MS = 100 * 60 * 1000;

export interface TakeHooks {
  onChange: () => void;
  onSettled: (run: TakeRun) => void;
}

export class TakeRun {
  readonly options: OrchestratorStartOptions;
  private readonly hooks: TakeHooks;
  private active: Map<StreamType, ActiveStream> = new Map();
  private takeStartedAt = 0;
  private outcome: Outcome | null = null;
  /** Per stream, once the take is declared: was it part of what the server assembled? */
  private declared = new Set<StreamType>();
  private completing = false;
  private aborted = false;
  private latestStreams: Partial<Record<StreamType, MediaStream>>;

  constructor(options: OrchestratorStartOptions, hooks: TakeHooks) {
    this.options = options;
    this.hooks = hooks;
    this.latestStreams = withLossless({ ...options.streams }, options.qualitySettings.audioQuality);
  }

  get id(): string { return this.options.recordingId; }

  async start(): Promise<void> {
    this.takeStartedAt = Math.min(this.options.takeOrigin ?? Date.now(), Date.now());
    // After a crash or refresh: what this take left in the journal, and where each stream's numbering continues.
    const plan = planResume(await takeJournal.segmentsOf(this.id, this.options.participantId));
    const entries = Object.entries(withLossless({ ...this.options.streams }, this.options.qualitySettings.audioQuality)) as [StreamType, MediaStream | undefined][];
    for (const [streamType, stream] of entries) {
      if (stream) await this.startStream(streamType, stream, plan[streamType]?.next ?? 0);
    }
    await this.adoptRecovered(plan);
  }

  /** Uploads what an earlier run of this take recorded but never sent, under its original numbers. */
  private async adoptRecovered(plan: ReturnType<typeof planResume>): Promise<void> {
    const o = this.options;
    for (const [streamType, p] of Object.entries(plan) as [StreamType, NonNullable<(typeof plan)[StreamType]>][]) {
      let entry = this.active.get(streamType);
      if (!entry) {
        const progress: PerStreamProgress = { streamType, participantId: o.participantId, recordingId: o.recordingId, percent: 0, uploadedBytes: 0, totalBytes: 0, speed: 0, status: 'uploading' };
        entry = { recorder: null, progress, segments: new Map(), summary: { segmentCount: p.next, truncated: false, interruptions: 0 }, startFailed: false };
        this.active.set(streamType, entry);
      }
      for (const seg of p.pending) {
        const blob = await takeJournal.readBlob(seg);
        if (!blob) {
          entry.segments.set(seg.index, { totalBytes: 0, uploadedBytes: 0, speed: 0, status: 'failed', error: 'Recovered segment had no media', attempts: 0, blob: null, worker: null });
          continue;
        }
        logger.info('[TakeRun] uploading a segment recovered after a crash', { streamType, index: seg.index, bytes: blob.size, take: this.id });
        this.uploadSegment(streamType, entry, { blob, index: seg.index, startOffsetMs: seg.startOffsetMs, durationMs: seg.lastChunkAt - seg.startedAt, journalKey: seg.key });
      }
      this.refresh(entry);
    }
    void this.maybeCompleteTake();
  }

  private async startStream(streamType: StreamType, stream: MediaStream, indexBase = 0): Promise<void> {
    const o = this.options;
    const progress: PerStreamProgress = {
      streamType, participantId: o.participantId, recordingId: o.recordingId,
      percent: 0, uploadedBytes: 0, totalBytes: 0, speed: 0, status: 'recording',
    };
    const entry: ActiveStream = { recorder: null as unknown as LocalRecorder, progress, segments: new Map(), summary: null, startFailed: false };
    entry.recorder = new LocalRecorder({
      stream, participantId: o.participantId, streamType, qualitySettings: o.qualitySettings, recordingId: o.recordingId,
      // Only a take joined or resumed mid-way has an earlier origin; a fresh take starts at its first segment.
      takeOrigin: o.takeOrigin !== undefined ? this.takeStartedAt : undefined,
      indexBase,
      journal: { takeId: o.recordingId, participantId: o.participantId, projectId: o.projectId, sessionId: o.sessionId, title: o.title },
      onSegment: (segment) => this.uploadSegment(streamType, entry, segment),
      onTakeEnd: (summary) => this.handleTakeEnd(streamType, entry, summary),
      onStreamLost: () => this.offerReplacement(streamType, entry),
      onError: (error) => { progress.error = error.message; this.hooks.onChange(); },
      onChunk: (bytes) => { progress.capturedBytes = (progress.capturedBytes ?? 0) + bytes; progress.lastCaptureAt = Date.now(); this.hooks.onChange(); },
    });
    this.active.set(streamType, entry);
    try {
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

  private uploadSegment(streamType: StreamType, entry: ActiveStream, segment: RecordedSegment): void {
    const upload: SegmentUpload = { totalBytes: segment.blob.size, uploadedBytes: 0, speed: 0, status: 'uploading', attempts: 0, blob: segment.blob, worker: null };
    entry.segments.set(segment.index, upload);
    this.sendSegment(streamType, entry, segment, upload);
  }

  private sendSegment(streamType: StreamType, entry: ActiveStream, segment: RecordedSegment, upload: SegmentUpload): void {
    if (this.aborted || !upload.blob) return;
    upload.attempts++;
    upload.uploadedBytes = 0;
    upload.worker = new RecordingUploadWorker({
      onProgress: (p) => { upload.uploadedBytes = p.uploadedBytes; upload.speed = p.speed; this.refresh(entry); },
      onComplete: () => {
        if (segment.journalKey) void takeJournal.markUploaded(segment.journalKey);
        upload.status = 'completed';
        upload.uploadedBytes = upload.totalBytes;
        upload.speed = 0;
        upload.blob = null;
        this.refresh(entry);
        void this.maybeCompleteTake();
      },
      onError: (error) => {
        upload.speed = 0;
        upload.error = error.message;
        const retry = upload.attempts < UPLOAD_ATTEMPTS && !this.aborted;
        logger.error('[TakeRun] segment upload failed', { streamType, index: segment.index, attempt: upload.attempts, retry, error: error.message });
        if (retry) {
          setTimeout(() => this.sendSegment(streamType, entry, segment, upload), UPLOAD_RETRY_MS * upload.attempts);
          return;
        }
        upload.status = 'failed';
        upload.blob = null;
        this.refresh(entry);
        void this.maybeCompleteTake();
      },
    });
    this.refresh(entry);
    const o = this.options;
    upload.worker.upload(upload.blob, {
      participantId: o.participantId, streamType, recordingId: o.recordingId, projectId: o.projectId, sessionId: o.sessionId,
      segmentIndex: segment.index, segmentStartMs: segment.startOffsetMs,
    });
  }

  private handleTakeEnd(streamType: StreamType, entry: ActiveStream, summary: TakeSummary): void {
    entry.summary = summary;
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

  async stop(): Promise<void> {
    await Promise.all(Array.from(this.active.values()).map(({ recorder }) =>
      recorder?.stop().catch((err) => logger.error('[TakeRun] recorder stop failed', err))));
  }

  abort(): void {
    this.aborted = true;
    this.active.forEach(({ recorder, segments }) => {
      try { recorder?.destroy(); } catch (err) { logger.debug('[TakeRun] destroy failed', { err: String(err) }); }
      segments.forEach((s) => s.worker?.abort());
    });
    this.active.clear();
  }

  private allSettled(): boolean {
    return Array.from(this.active.values()).every((entry) =>
      entry.summary !== null && Array.from(entry.segments.values()).every((s) => s.status !== 'uploading'));
  }

  /** Once every recorder has ended and every upload settled, declare the streams that fully landed. */
  private async maybeCompleteTake(): Promise<void> {
    if (this.aborted || this.completing || this.outcome || !this.allSettled()) return;
    this.completing = true;

    const streams: Partial<Record<StreamType, number>> = {};
    let failedUploads = 0;
    this.active.forEach((entry, streamType) => {
      const failed = Array.from(entry.segments.values()).filter((s) => s.status === 'failed').length;
      failedUploads += failed;
      // A stream missing a segment is never declared (the server would refuse to stitch across the gap);
      // the others still are, so one bad upload no longer costs the whole take.
      if (!failed && !entry.startFailed && entry.summary && entry.summary.segmentCount > 0) streams[streamType] = entry.summary.segmentCount;
    });

    if (Object.keys(streams).length === 0) {
      this.outcome = { ok: false, error: failedUploads ? `${failedUploads} segment upload(s) failed` : 'Nothing was recorded' };
    } else {
      (Object.keys(streams) as StreamType[]).forEach((s) => this.declared.add(s));
      const accepted = await this.postTakeComplete(streams);
      this.outcome = accepted.ok ? await this.waitForAssembly() : accepted;
    }
    this.completing = false;
    if (this.aborted) return;
    // Saved: the crash journal for this take is no longer needed. Kept on failure, so a later visit can retry.
    if (this.outcome.ok) void takeJournal.dropTake(this.id, this.options.participantId);
    this.active.forEach((entry) => this.refresh(entry, false));
    this.hooks.onSettled(this);
  }

  private async postTakeComplete(streams: Partial<Record<StreamType, number>>): Promise<Outcome> {
    const url = `${recordingApiOrigin()}/api/recordings/takes/${encodeURIComponent(this.id)}/complete`;
    const body = JSON.stringify({ streams, name: this.options.title || 'Recording', startedAt: this.takeStartedAt });
    let lastError = 'Could not reach the server';
    for (let attempt = 1; attempt <= TAKE_COMPLETE_ATTEMPTS; attempt++) {
      try {
        const res = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body });
        if (TAKE_ACCEPTED.has(res.status)) return { ok: true };
        const payload = await res.json().catch(() => ({})) as { message?: string };
        lastError = payload.message || `Server answered ${res.status}`;
        // 4xx other than 409 will not change on retry. 409 = a segment is still landing.
        if (res.status >= 400 && res.status < 500 && res.status !== 409) break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
      if (attempt < TAKE_COMPLETE_ATTEMPTS) await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
    logger.error('[TakeRun] take-complete failed', { recordingId: this.id, error: lastError });
    return { ok: false, error: lastError };
  }

  /** 202 only means queued: wait until the server says this participant's tracks exist, or failed. */
  private async waitForAssembly(): Promise<Outcome> {
    const url = `${recordingApiOrigin()}/api/recordings/takes/${encodeURIComponent(this.id)}/status`;
    const deadline = Date.now() + POLL_LIMIT_MS;
    while (!this.aborted && Date.now() < deadline) {
      try {
        const res = await fetch(url, { credentials: 'include' });
        if (res.status === 200) {
          const body = await res.json() as { status?: string; error?: string };
          if (body.status === 'ready') return { ok: true };
          if (body.status === 'error') return { ok: false, error: body.error || 'The server could not put this take together' };
        }
      } catch (err) {
        logger.debug('[TakeRun] take status check failed, will retry', { err: String(err) });
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    return { ok: false, error: 'The take is still being put together on the server. Check the Library in a few minutes.' };
  }

  /** Recompute one stream's progress from its segments and the take outcome. */
  private refresh(entry: ActiveStream, emit = true): void {
    const p = entry.progress;
    const uploads = Array.from(entry.segments.values());
    p.totalBytes = uploads.reduce((n, s) => n + s.totalBytes, 0);
    p.uploadedBytes = uploads.reduce((n, s) => n + s.uploadedBytes, 0);
    p.speed = uploads.reduce((n, s) => n + s.speed, 0);
    p.percent = p.totalBytes > 0 ? Math.min(100, Math.round((p.uploadedBytes / p.totalBytes) * 100)) : 0;

    const failedUpload = uploads.find((s) => s.status === 'failed');
    if (entry.startFailed) {
      p.status = 'failed';
    } else if (failedUpload) {
      p.status = 'failed';
      p.error = failedUpload.error;
    } else if (!entry.summary) {
      p.status = 'recording';
    } else if (this.outcome) {
      const ok = this.outcome.ok && this.declared.has(p.streamType);
      p.status = ok ? 'completed' : 'failed';
      if (!ok) p.error = this.outcome.error;
      if (ok) p.percent = 100;
    } else {
      p.status = 'uploading';
    }
    if (emit) this.hooks.onChange();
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
