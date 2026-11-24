import { logger } from '@/lib/logger';
import { browserRetryEnv, classifyError, HttpFailure, Stopped, withRetry } from './retry';
import { runPool, MAX_PARTS } from './scheduler';
import { DEFAULT_PART_SIZE, partLayout, planResume, type PartRange } from './resumePlan';
import { multipartRest, putPart } from './multipartApi';

/**
 * One large file sent to R2 in parts (backend /api/uploads/multipart): four
 * parts at a time, each part retried with backoff when the network drops
 * (lib/upload/retry), pausable (in-flight parts are aborted and sent again on
 * resume), and resumable after a reload from the parts the server already
 * holds (`resume`, lib/upload/resumePlan). The upload carries the file's
 * fingerprint and part size so the tray can match the file when it is chosen
 * again. Used only through lib/upload/uploadQueue.
 */

export interface ChunkUploaderOptions {
  file: File;
  projectId: string;
  /** One file of several imported together: its slot, "<recordingId>:<slot>" (backend services/multitrack/). */
  multitrack?: string;
  /** "lm:<ms>;h:<sha256>" (lib/upload/resumePlan fileFingerprint). */
  fingerprint?: string;
  /** Continue an upload the server holds instead of starting one. */
  resume?: { uploadId: string; partSize: number; parts: ReadonlyArray<{ partNumber: number; size: number }> };
  /** Bytes sent so far (parts done plus parts in flight). */
  onProgress?: (loaded: number) => void;
  /** Told when a request fails and is about to be tried again. */
  onRetry?: (delayMs: number) => void;
  /** Told once the upload exists on the server (its id, for the tray's paused list). */
  onUploadId?: (uploadId: string) => void;
}

export type RunResult = { kind: 'done'; recordingId: string | null } | { kind: 'stopped' };

export class ChunkUploader {
  private readonly file: File;
  private readonly opts: ChunkUploaderOptions;
  private partSize: number;
  private uploadId: string | null = null;
  private readonly done = new Set<number>();
  private readonly inFlight = new Map<number, number>();
  private readonly xhrs = new Set<XMLHttpRequest>();
  private stopped = false;
  private restarts = 0;
  private running: Promise<RunResult> | null = null;

  constructor(opts: ChunkUploaderOptions) {
    this.file = opts.file;
    this.opts = opts;
    this.partSize = opts.resume?.partSize ?? DEFAULT_PART_SIZE;
    if (opts.resume) {
      this.uploadId = opts.resume.uploadId;
      for (const n of planResume(this.file.size, this.partSize, opts.resume.parts).done) this.done.add(n);
    }
  }

  get id(): string | null { return this.uploadId; }

  /** Bytes the server holds plus bytes on their way. */
  loaded(): number {
    const layout = partLayout(this.file.size, this.partSize);
    let sum = 0;
    for (const p of layout) if (this.done.has(p.partNumber)) sum += p.end - p.start;
    for (const v of this.inFlight.values()) sum += v;
    return Math.min(sum, this.file.size);
  }

  /** Sends what is left and finishes the upload. Resolves `stopped` when paused or cancelled meanwhile. */
  async run(): Promise<RunResult> {
    // A run paused a moment ago may still be finishing a request: let it end
    // first, so the same part is never sent and recorded by two runs at once.
    if (this.running) await this.running.catch(() => undefined);
    this.stopped = false;
    this.running = this.send();
    return this.running;
  }

  private async send(): Promise<RunResult> {
    try {
      if (!this.uploadId) await this.initiate();
      const todo = partLayout(this.file.size, this.partSize).filter((p) => !this.done.has(p.partNumber));
      await runPool(todo, MAX_PARTS, (p) => this.sendPart(p), () => this.stopped);
      if (this.stopped) return { kind: 'stopped' };
      return await this.finalize();
    } catch (e) {
      if (this.stopped || e instanceof Stopped) return { kind: 'stopped' };
      if (classifyError(e) === 'gone' && this.restarts < 1) {
        // The server or R2 no longer has this upload (expired, discarded elsewhere): start it again once.
        logger.warn('[ChunkUploader] upload gone, starting again', { uploadId: this.uploadId });
        this.restarts++;
        this.uploadId = null;
        this.partSize = DEFAULT_PART_SIZE;
        this.done.clear();
        return this.send();
      }
      throw e;
    }
  }

  /** Stops sending; parts on their way are aborted and sent again on the next run. */
  pause(): void {
    this.stopped = true;
    for (const x of this.xhrs) x.abort();
    this.xhrs.clear();
    this.inFlight.clear();
    this.report();
  }

  /** Stops and discards the upload on the server (R2 drops its parts). */
  async cancel(): Promise<void> {
    this.pause();
    if (!this.uploadId) return;
    try { await multipartRest(`/${encodeURIComponent(this.uploadId)}`, 'DELETE'); } catch (e) { logger.warn('[ChunkUploader] abort failed', e); }
  }

  private retryEnv() {
    return { ...browserRetryEnv(() => this.stopped), onRetry: (_a: number, delay: number, e: unknown) => { logger.warn('[ChunkUploader] retrying', { delay, error: (e as Error).message }); this.opts.onRetry?.(delay); } };
  }

  private async initiate(): Promise<void> {
    const parts = partLayout(this.file.size, this.partSize).length;
    const data = await withRetry(() => multipartRest<{ success: boolean; message?: string; uploadId: string }>('', 'POST', {
      projectId: this.opts.projectId,
      fileName: this.file.name,
      fileSize: this.file.size,
      fileType: fileKind(this.file),
      mimeType: this.file.type || 'application/octet-stream',
      totalParts: parts,
      partSize: this.partSize,
      ...(this.opts.fingerprint ? { fingerprint: this.opts.fingerprint } : {}),
      ...(this.opts.multitrack ? { multitrack: this.opts.multitrack } : {}),
    }), this.retryEnv());
    if (!data.success || !data.uploadId) throw new HttpFailure(data.message || 'Could not start the upload', 400);
    this.uploadId = data.uploadId;
    this.opts.onUploadId?.(data.uploadId);
  }

  private async sendPart(p: PartRange): Promise<void> {
    const base = `/${encodeURIComponent(this.uploadId as string)}`;
    const blob = this.file.slice(p.start, p.end);
    await withRetry(async () => {
      const { url } = await multipartRest<{ url: string }>(`${base}/part-url`, 'POST', { partNumber: p.partNumber });
      if (this.stopped) throw new Stopped();
      let xhr: XMLHttpRequest | null = null;
      try {
        const etag = await putPart(url, blob, (bytes) => { this.inFlight.set(p.partNumber, bytes); this.report(); }, (x) => {
          if (xhr) this.xhrs.delete(xhr);
          xhr = x;
          if (x) this.xhrs.add(x);
        });
        await multipartRest(`${base}/parts`, 'POST', { partNumber: p.partNumber, ETag: etag, size: blob.size });
      } finally {
        this.inFlight.delete(p.partNumber);
      }
    }, this.retryEnv());
    this.done.add(p.partNumber);
    this.report();
  }

  private async finalize(): Promise<RunResult> {
    const base = `/${encodeURIComponent(this.uploadId as string)}`;
    // Not retried by itself: the server completes the R2 upload and makes the
    // recording in one call, so a repeat after a lost answer would fail. A
    // failure here shows the file as stopped with Retry.
    const data = await withRetry(() => multipartRest<{ success: boolean; message?: string; recordingId: string | null }>(`${base}/finalize`, 'POST', {}), { ...this.retryEnv(), attempts: 1 });
    if (!data.success) throw new HttpFailure(data.message || 'Could not finish the upload', 400);
    return { kind: 'done', recordingId: data.recordingId ?? null };
  }

  private report(): void { this.opts.onProgress?.(this.loaded()); }
}

const AUDIO_EXT = ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'aif', 'aiff', 'caf', 'wma'];

/** Only a hint: the server reads the file itself and decides. */
function fileKind(file: File): 'video' | 'audio' | 'image' {
  const t = file.type.toLowerCase();
  if (t.startsWith('video/')) return 'video';
  if (t.startsWith('audio/')) return 'audio';
  if (t.startsWith('image/')) return 'image';
  return AUDIO_EXT.includes(file.name.split('.').pop()?.toLowerCase() || '') ? 'audio' : 'video';
}
