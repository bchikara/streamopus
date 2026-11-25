import { backoffDelay, classifyError, PART_BACKOFF, type FailureKind } from './retry';
import type { UploadLink } from './uploadLink';

/**
 * One recorded segment sent to R2 WHILE it is being recorded: every chunk the
 * recorder hands over is written to the crash journal, and as soon as a full
 * part's worth of bytes exists it is uploaded as the next part of the
 * segment's multipart upload. Memory stays flat on a two-hour take: a chunk is
 * dropped from memory once the journal holds it, and the journal drops it once
 * the part holding it is on the server. Only a journal that cannot write
 * (private mode, storage full) makes chunks wait in memory, and only until
 * their part is up.
 *
 * Uploads never stop the recording. A request that gets no answer is tried
 * again with backoff for as long as it takes (waiting for the browser to come
 * back online without counting tries); a server that keeps failing gives up
 * after RETRY_LIMIT tries, and a refusal (4xx) at once. A segment that gives
 * up is `failed` and the take declares it lost, so the server records the
 * gap instead of hiding it. After a crash the upload continues under the same
 * id from the first part R2 does not hold (`resume`).
 *
 * Pure: storage, network and time are injected, so
 * lib/recording/__checks__/offline-upload.check.mjs drives a two-hour take.
 */

/** Every part but the last is exactly this size: R2 requires equal parts (and 5 MiB at least). */
export const SEGMENT_PART_BYTES = 8 * 1024 * 1024;
/** Server errors (5xx, 429) in a row before the segment gives up. No answer at all never gives up. */
export const RETRY_LIMIT = 40;

export interface ChunkRef { seq: number; offset: number; size: number }

/** Where a segment's chunks live until their part is on the server (lib/recording/takeJournal). */
export interface SegmentStore {
  /** Durably keep a chunk; false when it could not be kept (it then stays in memory). */
  put(chunk: ChunkRef, data: Blob): Promise<boolean>;
  /** The chunks with seq in [fromSeq, toSeq], oldest first; missing ones are left out. */
  read(fromSeq: number, toSeq: number): Promise<Array<{ seq: number; data: Blob }>>;
  /** Drop every chunk with seq <= uptoSeq: their bytes are on the server. */
  release(uptoSeq: number): Promise<void>;
  /** Remember how far the upload got, for a resume after a crash. */
  saveProgress(progress: { uploadId: string; partSize: number; partsDone: number; bytes: number; ended: boolean }): Promise<void>;
}

export interface SegmentTransport {
  /** Starts the multipart upload; resolves with its id. */
  initiate(): Promise<string>;
  putPart(uploadId: string, partNumber: number, data: Blob): Promise<void>;
  finalize(uploadId: string, totalParts: number): Promise<void>;
}

export interface SegmentResume {
  uploadId: string | null;
  partsDone: number;
  partSize: number;
  /** The chunks still in the journal, oldest first. */
  chunks: ChunkRef[];
  /** Bytes the segment held when the page went away. */
  bytes: number;
}

export type SegmentUploadStatus = 'uploading' | 'completed' | 'failed';

export interface StreamingSegmentOptions {
  store: SegmentStore;
  transport: SegmentTransport;
  link: UploadLink;
  partSize?: number;
  resume?: SegmentResume;
  random?: () => number;
  /** Something a progress line would show changed. */
  onChange?: () => void;
  onLog?: (event: string, detail: Record<string, unknown>) => void;
}

interface HeldChunk extends ChunkRef { data: Blob | null }

export class StreamingSegmentUpload {
  readonly partSize: number;
  private readonly opts: StreamingSegmentOptions;
  private chunks: HeldChunk[] = [];
  private nextSeq = 0;
  private recorded = 0;
  private uploadId: string | null = null;
  private partsDone = 0;
  private ended = false;
  private pumping = false;
  private repump = false;
  private finished: SegmentUploadStatus = 'uploading';
  private stopped = false;
  private failures = 0;
  private waitingForNetwork = false;
  private resolveDone: (s: SegmentUploadStatus) => void = () => undefined;
  readonly done: Promise<SegmentUploadStatus>;
  error: string | null = null;

  constructor(opts: StreamingSegmentOptions) {
    this.opts = opts;
    this.partSize = opts.resume?.partSize ?? opts.partSize ?? SEGMENT_PART_BYTES;
    this.done = new Promise((r) => { this.resolveDone = r; });
    const r = opts.resume;
    if (r) {
      this.uploadId = r.uploadId;
      this.partsDone = r.uploadId ? r.partsDone : 0;
      this.chunks = r.chunks.map((c) => ({ ...c, data: null }));
      const last = r.chunks[r.chunks.length - 1];
      this.recorded = Math.max(r.bytes, last ? last.offset + last.size : 0);
      this.nextSeq = last ? last.seq + 1 : 0;
    }
  }

  get status(): SegmentUploadStatus { return this.finished; }
  get recordedBytes(): number { return this.recorded; }
  get uploadedBytes(): number { return this.finished === 'completed' ? this.recorded : Math.min(this.recorded, this.partsDone * this.partSize); }
  /** Bytes held in memory right now (chunks the journal has not taken yet). */
  get memoryBytes(): number { return this.chunks.reduce((n, c) => n + (c.data ? c.size : 0), 0); }
  /** Parts are waiting because the network is down or failing. */
  get waiting(): boolean { return this.waitingForNetwork; }

  /** The next chunk of the segment, in recording order. */
  push(data: Blob): void {
    if (this.ended || this.stopped || data.size === 0) return;
    const ref: HeldChunk = { seq: this.nextSeq++, offset: this.recorded, size: data.size, data };
    this.recorded += data.size;
    this.chunks.push(ref);
    void this.opts.store.put({ seq: ref.seq, offset: ref.offset, size: ref.size }, data).then((kept) => {
      // Journaled: the journal is the copy now. Not journaled: keep it in memory until its part is up.
      if (kept) ref.data = null;
    }, () => undefined);
    this.pump();
  }

  /** The recorder closed the segment: send what is left and finish. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.pump();
  }

  /** Stop for good (take aborted). Nothing more is sent. */
  abort(): void {
    this.stopped = true;
    this.chunks.forEach((c) => { c.data = null; });
  }

  private totalParts(): number {
    return Math.max(1, Math.ceil(this.recorded / this.partSize));
  }

  /** The next part, once all of its bytes exist; null when none is ready. */
  private nextPart(): { number: number; start: number; end: number } | null {
    const number = this.partsDone + 1;
    const start = this.partsDone * this.partSize;
    const full = start + this.partSize;
    if (this.recorded >= full) return { number, start, end: full };
    if (this.ended && start < this.recorded) return { number, start, end: this.recorded };
    return null;
  }

  private pump(): void {
    if (this.stopped || this.finished !== 'uploading') return;
    // Asked again while running (a chunk or the end arrived meanwhile): run once more after this pass.
    if (this.pumping) { this.repump = true; return; }
    this.pumping = true;
    void this.run().finally(() => {
      this.pumping = false;
      if (!this.repump) return;
      this.repump = false;
      this.pump();
    });
  }

  private async run(): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      const part = this.nextPart();
      if (!part) {
        if (this.ended && this.partsDone * this.partSize >= this.recorded) await this.attempt(() => this.finish());
        return;
      }
      const sent = await this.attempt(() => this.sendPart(part));
      if (!sent) return;
    }
  }

  /** Runs one step until it succeeds; false once the segment gave up. */
  private async attempt(step: () => Promise<void>): Promise<boolean> {
    for (;;) {
      if (this.stopped || this.finished === 'failed') return false;
      try {
        await step();
        this.failures = 0;
        this.opts.link.reportSuccess();
        if (this.waitingForNetwork) { this.waitingForNetwork = false; this.opts.onChange?.(); }
        return true;
      } catch (e) {
        if (!(await this.recover(e, classifyError(e)))) return false;
      }
    }
  }

  /** After a failed step: wait and try again (true), or give up (false). */
  private async recover(e: unknown, kind: FailureKind): Promise<boolean> {
    const message = e instanceof Error ? e.message : String(e);
    this.failures++;
    if (kind === 'gone' && this.uploadId && this.partsDone === 0 && this.failures < RETRY_LIMIT) {
      // The server lost an upload that holds nothing yet: start it again.
      this.uploadId = null;
      return true;
    }
    if (kind === 'fatal' || kind === 'gone' || (kind === 'retry' && this.failures >= RETRY_LIMIT)) {
      this.fail(message);
      return false;
    }
    this.opts.link.reportFailure(kind);
    if (!this.waitingForNetwork) { this.waitingForNetwork = true; this.opts.onChange?.(); }
    const delay = backoffDelay(this.failures - 1, PART_BACKOFF, this.opts.random);
    this.opts.onLog?.('retry', { kind, delay, failures: this.failures, error: message });
    await this.opts.link.sleep(delay);
    // No answer at all: wait for the network without using up tries.
    if (kind === 'network') await this.opts.link.waitOnline();
    return true;
  }

  private async ensureUpload(): Promise<string> {
    if (!this.uploadId) {
      this.uploadId = await this.opts.transport.initiate();
      await this.saveProgress();
    }
    return this.uploadId;
  }

  private async sendPart(part: { number: number; start: number; end: number }): Promise<void> {
    const uploadId = await this.ensureUpload();
    const data = await this.bytes(part.start, part.end);
    await this.opts.transport.putPart(uploadId, part.number, data);
    this.partsDone = part.number;
    await this.release(part.end);
    await this.saveProgress();
    this.opts.onChange?.();
  }

  private async finish(): Promise<void> {
    if (this.recorded === 0) throw new Error('Nothing was recorded in this segment');
    const uploadId = await this.ensureUpload();
    await this.opts.transport.finalize(uploadId, this.totalParts());
    this.finished = 'completed';
    this.chunks = [];
    this.opts.onChange?.();
    this.resolveDone('completed');
  }

  private fail(message: string): void {
    this.error = message;
    this.finished = 'failed';
    this.chunks.forEach((c) => { c.data = null; });
    this.opts.onLog?.('failed', { error: message });
    this.opts.onChange?.();
    this.resolveDone('failed');
  }

  /** The bytes [start, end) of the segment, from memory or the journal. */
  private async bytes(start: number, end: number): Promise<Blob> {
    const covering = this.chunks.filter((c) => c.offset < end && c.offset + c.size > start);
    const first = covering[0];
    if (!first || first.offset > start) throw lost(`bytes ${start}-${end} are no longer kept`);
    const fromJournal = covering.some((c) => !c.data)
      ? new Map((await this.opts.store.read(first.seq, covering[covering.length - 1].seq)).map((c) => [c.seq, c.data]))
      : new Map<number, Blob>();
    const pieces: Blob[] = [];
    let cursor = first.offset;
    for (const c of covering) {
      const data = c.data ?? fromJournal.get(c.seq);
      if (!data || c.offset !== cursor) throw lost(`chunk ${c.seq} is missing`);
      pieces.push(data);
      cursor += c.size;
    }
    if (cursor < end) throw lost(`bytes up to ${end} are missing`);
    return new Blob(pieces).slice(start - first.offset, end - first.offset);
  }

  /** Forget every chunk wholly below `upTo`: it is on the server. */
  private async release(upTo: number): Promise<void> {
    let last = -1;
    while (this.chunks.length && this.chunks[0].offset + this.chunks[0].size <= upTo) {
      last = this.chunks[0].seq;
      this.chunks.shift();
    }
    if (last >= 0) await this.opts.store.release(last).catch(() => undefined);
  }

  private async saveProgress(): Promise<void> {
    if (!this.uploadId) return;
    await this.opts.store.saveProgress({ uploadId: this.uploadId, partSize: this.partSize, partsDone: this.partsDone, bytes: this.recorded, ended: this.ended })
      .catch(() => undefined);
  }
}

/** Bytes the segment needs are gone (the journal lost them): a plain Error, which is never retried. */
function lost(message: string): Error {
  return new Error(`Recorded media lost: ${message}`);
}
