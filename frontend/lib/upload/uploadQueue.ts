import { logger } from '@/lib/logger';
import { ChunkUploader } from './ChunkUploader';
import { discardUpload, listPausedUploads, sendingWithLink, sendSmallFile, type PausedUpload } from './multipartApi';
import { browserRetryEnv, classifyError, withRetry } from './retry';
import { edgeHash, fileFingerprint, fingerprintText, matchPicked, planResume } from './resumePlan';
import { addSample, ACTIVE, PENDING, pickToStart, rateOf, secondsLeft, type JobState, type Sample } from './scheduler';

/**
 * Every file on its way up, for the whole tab: the upload tray
 * (components/tape/uploadTray/UploadTray) reads it, Add recordings and the
 * editor's media bin add to it (lib/upload/addFiles). Two files at a time;
 * large ones in resumable parts (ChunkUploader), small ones in one request.
 * Also the uploads the server still holds from an earlier visit ("2 uploads
 * paused"), resumed when the same file is chosen again. A tiny external store
 * read with useSyncExternalStore, like lib/studio/stageStore.
 */

/** Files up to this size go in one request (POST /api/upload); larger ones in parts. */
export const DIRECT_LIMIT = 10 * 1024 * 1024;

export interface UploadJob {
  id: string;
  name: string;
  size: number;
  projectId: string;
  projectName: string;
  multitrack?: string;
  state: JobState;
  loaded: number;
  speed: number;
  secondsLeft: number | null;
  /** One request: cannot be paused part way. */
  small: boolean;
  /** A request failed and is being tried again. */
  reconnecting: boolean;
  error?: string;
  uploadId: string | null;
}

export interface QueueSnapshot { jobs: UploadJob[]; paused: PausedUpload[]; pausedLoaded: boolean }

export interface EnqueueOptions {
  multitrack?: string;
  projectName?: string;
  onProgress?: (percent: number) => void;
  onState?: (state: JobState) => void;
  resume?: PausedUpload;
  fingerprint?: string;
}

interface Waiter { resolve: (recordingId: string | null) => void; reject: (e: Error) => void }
interface Entry { job: UploadJob; file: File; opts: EnqueueOptions; uploader: ChunkUploader | null; samples: Sample[]; waiters: Waiter[] }

const entries: Entry[] = [];
let paused: PausedUpload[] = [];
let pausedLoaded = false;
let snapshot: QueueSnapshot = { jobs: [], paused: [], pausedLoaded: false };
const listeners = new Set<() => void>();
const finished = new Set<(job: UploadJob) => void>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

const warnOnLeave = (e: BeforeUnloadEvent) => { e.preventDefault(); };
let guarding = false;

function flush(): void {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  const active = new Set(entries.map((e) => e.job.uploadId).filter(Boolean));
  snapshot = { jobs: entries.map((e) => ({ ...e.job })), paused: paused.filter((p) => !active.has(p.uploadId)), pausedLoaded };
  // Leaving mid-upload would stop it: the browser asks first (Google Drive does the same).
  const pending = entries.some((e) => PENDING.has(e.job.state));
  if (typeof window !== 'undefined' && pending !== guarding) {
    guarding = pending;
    if (pending) window.addEventListener('beforeunload', warnOnLeave); else window.removeEventListener('beforeunload', warnOnLeave);
  }
  listeners.forEach((l) => l());
}

/** Progress is told at most every 250 ms; state changes at once. */
function emit(now = true): void {
  if (now) { flush(); return; }
  if (!flushTimer) flushTimer = setTimeout(flush, 250);
}

function setState(e: Entry, state: JobState, extra: Partial<UploadJob> = {}): void {
  Object.assign(e.job, { state, ...extra });
  if (!ACTIVE.has(state)) Object.assign(e.job, { speed: 0, secondsLeft: null, reconnecting: false });
  e.opts.onState?.(state);
  emit();
}

function onLoaded(e: Entry, loaded: number): void {
  const now = Date.now();
  e.samples = addSample(e.samples, { at: now, bytes: loaded });
  const speed = rateOf(e.samples, now);
  Object.assign(e.job, { loaded, speed, secondsLeft: secondsLeft(e.job.size - loaded, speed), reconnecting: false });
  e.opts.onProgress?.(e.job.size ? (loaded / e.job.size) * 100 : 0);
  emit(false);
}

function settle(e: Entry, error?: Error, recordingId: string | null = null): void {
  const waiters = e.waiters.splice(0);
  for (const w of waiters) if (error) w.reject(error); else w.resolve(recordingId);
}

async function sendSmall(e: Entry): Promise<string | null> {
  // A repeat of a multitrack file after a lost answer would be refused (its slot is taken): sent once.
  const env = { ...browserRetryEnv(() => e.job.state === 'cancelled'), attempts: e.job.multitrack ? 1 : 4 };
  return withRetry(() => sendSmallFile(e.file, e.job.projectId, e.job.multitrack), env);
}

function uploaderFor(e: Entry, fingerprint: string): ChunkUploader {
  if (e.uploader) return e.uploader;
  const r = e.opts.resume;
  e.uploader = new ChunkUploader({
    file: e.file, projectId: e.job.projectId, multitrack: e.job.multitrack, fingerprint,
    ...(r ? { resume: { uploadId: r.uploadId, partSize: r.partSize, parts: r.parts } } : {}),
    onProgress: (loaded) => onLoaded(e, loaded),
    onRetry: () => { e.job.reconnecting = true; emit(); },
    onUploadId: (uploadId) => { e.job.uploadId = uploadId; emit(); },
  });
  return e.uploader;
}

async function start(e: Entry): Promise<void> {
  setState(e, 'uploading', { error: undefined });
  e.samples = [];
  try {
    let recordingId: string | null = null;
    if (e.job.small) {
      recordingId = await sendSmall(e);
    } else {
      const fp = e.opts.fingerprint ?? (e.opts.fingerprint = await fileFingerprint(e.file));
      const r = await uploaderFor(e, fp).run();
      if (r.kind === 'stopped') return;
      recordingId = r.recordingId;
    }
    // Cancelled while its one request was on its way: the file arrived anyway, but the tray keeps "cancelled".
    if (e.job.state === 'cancelled') return;
    e.job.loaded = e.job.size;
    setState(e, 'done');
    settle(e, undefined, recordingId);
    finished.forEach((l) => l({ ...e.job }));
  } catch (err) {
    if (e.job.state === 'cancelled' || e.job.state === 'paused') return;
    const kind = classifyError(err);
    const message = err instanceof Error ? err.message : 'Upload failed';
    logger.error('Upload failed', { name: e.job.name, kind, message });
    // Lost connection or the server busy for too long: stays resumable (Retry). Refused: failed.
    if (!e.job.small && (kind === 'network' || kind === 'retry')) setState(e, 'stopped', { error: 'Upload stopped. Check your connection and retry.' });
    else { setState(e, 'failed', { error: message }); settle(e, new Error(message)); }
  } finally {
    pump();
  }
}

function pump(): void {
  for (const id of pickToStart(entries.map((e) => e.job))) {
    const e = entries.find((x) => x.job.id === id);
    if (e) void start(e);
  }
}

const find = (id: string): Entry | undefined => entries.find((e) => e.job.id === id);

export const uploadQueue = {
  get: (): QueueSnapshot => snapshot,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  /** Told when any file is in (the Library reloads its list). */
  onFinished(l: (job: UploadJob) => void) { finished.add(l); return () => { finished.delete(l); }; },

  /** Adds a file; resolves with its recording's id (null when not told) once it is in, rejects when refused or cancelled. */
  add(file: File, projectId: string, opts: EnqueueOptions = {}): Promise<string | null> {
    const r = opts.resume;
    const job: UploadJob = {
      id: `u${++seq}`, name: file.name, size: file.size, projectId, projectName: opts.projectName ?? r?.projectName ?? '',
      multitrack: opts.multitrack ?? r?.multitrack ?? undefined, state: 'queued', speed: 0, secondsLeft: null,
      loaded: r ? planResume(file.size, r.partSize, r.parts).doneBytes : 0,
      // A phone link may only use the resumable route (it lists the link's files for the desktop).
      small: !r && !sendingWithLink() && file.size <= DIRECT_LIMIT, reconnecting: false, uploadId: r?.uploadId ?? null,
    };
    if (r) paused = paused.filter((p) => p.uploadId !== r.uploadId);
    const promise = new Promise<string | null>((resolve, reject) => {
      entries.push({ job, file, opts, uploader: null, samples: [], waiters: [{ resolve, reject }] });
    });
    opts.onState?.('queued');
    emit();
    pump();
    return promise;
  },

  pause(id: string): void {
    const e = find(id);
    if (!e || e.job.small || !(e.job.state === 'uploading' || e.job.state === 'queued')) return;
    e.uploader?.pause();
    setState(e, 'paused');
    pump();
  },

  /** Resume a paused file, or retry a stopped one: it continues from the parts already in. */
  resume(id: string): void {
    const e = find(id);
    if (!e || !(e.job.state === 'paused' || e.job.state === 'stopped' || (e.job.state === 'failed' && !e.job.small))) return;
    setState(e, 'queued', { error: undefined });
    pump();
  },

  async cancel(id: string): Promise<void> {
    const e = find(id);
    if (!e || e.job.state === 'done' || e.job.state === 'cancelled') return;
    setState(e, 'cancelled');
    settle(e, new Error('Cancelled'));
    pump();
    await e.uploader?.cancel();
  },

  /** Takes finished, failed and cancelled files off the tray. */
  clearFinished(): void {
    for (let i = entries.length - 1; i >= 0; i--) if (!PENDING.has(entries[i].job.state) && entries[i].job.state !== 'paused' && entries[i].job.state !== 'stopped') entries.splice(i, 1);
    emit();
  },

  /** The uploads the server still holds from an earlier visit (once per page load; again with `force`). */
  async loadPaused(force = false): Promise<void> {
    if (pausedLoaded && !force) return;
    try { paused = await listPausedUploads(); } catch (e) { logger.warn('Could not list paused uploads', e); paused = []; }
    pausedLoaded = true;
    emit();
  },

  /** Discard: the server aborts it in R2. */
  async discard(uploadId: string): Promise<void> {
    await discardUpload(uploadId);
    paused = paused.filter((p) => p.uploadId !== uploadId);
    emit();
  },

  /** The person chose files again: each that is the same file as a paused upload continues it. */
  async resumePicked(files: File[]): Promise<{ resumed: number; unmatched: Array<{ name: string; reason: 'none' | 'changed' }> }> {
    const taken = new Set<string>(entries.map((e) => e.job.uploadId).filter((x): x is string => Boolean(x)));
    const unmatched: Array<{ name: string; reason: 'none' | 'changed' }> = [];
    let resumed = 0;
    for (const file of files) {
      const hash = await edgeHash(file);
      const m = matchPicked(paused, file, hash, taken);
      if (!m.upload) { unmatched.push({ name: file.name, reason: m.reason }); continue; }
      taken.add(m.upload.uploadId);
      resumed++;
      void uploadQueue.add(file, m.upload.projectId, { resume: m.upload, fingerprint: fingerprintText(file.lastModified, hash) }).catch(() => undefined);
    }
    return { resumed, unmatched };
  },
};
