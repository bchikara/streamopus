import { randomUUID } from 'crypto';
import { badgeForHome, showHome } from '../whiteLabel/badge';
import { siteOf } from './endCard';
import { env } from '../../config/env';
import fs from 'fs';
import path from 'path';
import { Export } from '../../models/Project';
import { buildEditSource, ownedRecording } from '../editSource';
import { addedSources } from '../editSources';
import { ANY_VIEWER } from '../workspaceAccess';
import type { EditDoc } from '../../utils/editSchema';
import { logger } from '../../utils/logger';
import { audioJob, gifJob, stillJob, tracksJob, videoJob, type JobEnv, type JobResult, type LocalFile } from './exportJobs';
import { timelineJob } from './timelineJob';
import { fillPictureSizes } from './trackSizes';
import { claimExport, endExport, registerRun, removeWorkDir, saveProgress, unregisterRun, workDirOf, type ExportRow } from './exportStore';
import { CancelledError, killLeftovers } from './ffmpegRun';
import { ExportError } from './inputs';
import type { AudioFormat } from './planAudio';
import { planSources, type Resolution } from './planTimeline';
import { deleteExportFiles, uploadFile } from './storage';
import { CODECS, QUALITIES, type Codec, type Quality } from './codecs';

/**
 * Renders one export from start to finish: the row moves to rendering, the
 * work is done in the export's own folder, the files are stored, the row
 * becomes ready (or error, in plain words), and the folder is removed.
 *
 * It can be called again for the same export after a crash: chunk files that
 * were finished are still in the folder and are not rendered again.
 */

/** Bumped when the renderer changes what a chunk looks like, so half-finished work from an older version is thrown away. */
const ENGINE = 'export-2';
const SAVE_EVERY_MS = 2000;
const GENERIC = 'The export could not be finished. Try again.';
const GONE = 'The recording this edit was made from is no longer there.';
const ADDED_GONE = 'A recording this edit plays from is no longer in the show. Open the edit to remove it, then export again.';

export type RunOutcome = 'ready' | 'error' | 'cancelled' | 'skipped';

/** Saves progress every couple of seconds and stops the render when the row says it is no longer wanted. */
function progressKeeper(exportId: string, claim: string, control: AbortController, from: number) {
  const startedAt = Date.now();
  let progress = from;
  let saved = -1;
  let busy = false;
  const save = async () => {
    if (busy || control.signal.aborted) return;
    busy = true;
    try {
      const gained = progress - from;
      const eta = gained > 0.02 ? Math.round(((Date.now() - startedAt) / 1000) * ((1 - progress) / gained)) : undefined;
      saved = progress;
      if (!(await saveProgress(exportId, claim, Math.round(progress * 1000) / 1000, eta))) control.abort();
    } catch (error) {
      logger.warn('Export progress not saved', { exportId, error: (error as Error).message });
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => { void save(); }, SAVE_EVERY_MS);
  return {
    report: (fraction: number) => { progress = Math.max(progress, Math.min(0.99, fraction)); },
    stop: () => clearInterval(timer),
    saved: () => saved,
  };
}

function prepareWorkDir(exportId: string): string {
  const dir = workDirOf(exportId);
  const marker = path.join(dir, 'engine');
  if (fs.existsSync(dir) && (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8') !== ENGINE)) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(marker, ENGINE);
  return dir;
}

async function loadJob(row: ExportRow, workDir: string, signal: AbortSignal, report: (f: number) => void): Promise<JobEnv> {
  const recording = await ownedRecording(String(row.recordingId), String(row.userId));
  if (!recording) throw new ExportError(GONE);
  const source = await buildEditSource(recording);
  const doc = row.doc as EditDoc;
  // Added sources are checked again against the take's show (one may have been deleted or moved since).
  // The document was checked against the requester's access when the export was asked for (editExportController).
  const added = await addedSources(doc, recording, { userId: ANY_VIEWER });
  if (added.length < (doc.sources?.length ?? 0)) throw new ExportError(ADDED_GONE);
  const sources = planSources(source, added);
  // 4K is checked against every picture's size; takes recorded in Cue get theirs read from the file once (trackSizes.ts).
  if (row.resolution === '4k') await fillPictureSizes(sources, doc);
  return {
    doc: { ...doc, people: doc.people ?? {} }, source, sources, name: row.name, workDir, signal, report,
    resolution: (row.resolution ?? '1080p') as Resolution, audioFormat: (['wav', 'mp3', 'm4a'].includes(row.format) ? row.format : 'mp3') as AudioFormat,
    userId: String(row.userId), ...optionsOf(row),
    // "Made with Cue" end card on video exports while the plan shows the badge and white label is off (services/whiteLabel/badge.ts).
    ...((row.kind ?? 'video') === 'video' && (await badgeForHome(await showHome(recording.projectId, row.userId))).show ? { endCard: { site: siteOf(env.FRONTEND_URL.split(',')[0].trim()) } } : {}),
  };
}

const isCodec = (v: unknown): v is Codec => (CODECS as readonly unknown[]).includes(v);
const isQuality = (v: unknown): v is Quality => (QUALITIES as readonly unknown[]).includes(v);

/** The choices an export was asked for beyond kind and format (exports made before them have none: 30 fps, the whole edit). */
function optionsOf(row: ExportRow): Partial<JobEnv> {
  return {
    ...(row.fps ? { fps: row.fps } : {}),
    ...(row.range ? { range: { from: row.range.from, to: row.range.to } } : {}),
    ...(typeof row.at === 'number' ? { at: row.at } : {}),
    ...(row.kind === 'timeline' ? { timelineFormat: row.format === 'xml' ? 'xml' as const : 'fcpxml' as const, withMedia: row.withMedia === true } : {}),
    ...(row.gifWidth ? { gifWidth: row.gifWidth } : {}),
    // Separate tracks take an editing codec too (rec-pro-codecs; exportOptions.ts encodingOf allows only H.264, ProRes or DNxHR there).
    ...((row.kind === 'video' || row.kind === 'tracks') && isCodec(row.codec) ? { codec: row.codec } : {}),
    ...((row.kind === 'video' || row.kind === 'tracks') && isQuality(row.quality) ? { quality: row.quality } : {}),
    // A show's intro and outro go on whole audio and video exports only (a part of an edit is a clip, not an episode).
    ...(row.bookends && !row.range && (row.kind === 'audio' || row.kind === 'video') ? { bookends: row.bookends } : {}),
    ...(row.takeChapters?.length ? { chapters: row.takeChapters.map((c) => ({ startSec: c.startSec, title: c.title })) } : {}),
    ...(row.subtitles && row.subtitleCues?.length ? { subtitles: { cues: row.subtitleCues.map((c) => ({ start: c.start, end: c.end, text: c.text, ...(c.speaker ? { speaker: c.speaker } : {}) })), sidecar: Boolean(row.subtitles.sidecar), track: Boolean(row.subtitles.track), ...(row.subtitles.language ? { language: row.subtitles.language } : {}) } } : {}),
  };
}

const JOBS: Record<string, (e: JobEnv) => Promise<JobResult>> = { audio: audioJob, tracks: tracksJob, still: stillJob, gif: gifJob, video: videoJob, timeline: timelineJob };

async function store(row: ExportRow, files: LocalFile[], signal: AbortSignal, report: (f: number) => void, uploaded: string[]) {
  const total = files.reduce((sum, f) => sum + fs.statSync(f.path).size, 0);
  const out: Array<{ key: string; name: string; sizeBytes: number; contentType: string; personId?: string }> = [];
  let sent = 0;
  for (const [i, f] of files.entries()) {
    const key = `uploads/exports/${row.userId}/${row._id}/${row.claim}-${i}${path.extname(f.name).toLowerCase()}`;
    uploaded.push(key);
    const size = fs.statSync(f.path).size;
    await uploadFile(key, f.path, f.contentType, { signal, onProgress: (p) => report((sent + size * p) / Math.max(1, total)) });
    sent += size;
    out.push({ key, name: f.name, sizeBytes: size, contentType: f.contentType, ...(f.personId ? { personId: f.personId } : {}) });
  }
  return { files: out, sizeBytes: total };
}

async function render(row: ExportRow, control: AbortController, workDir: string, uploaded: string[]): Promise<RunOutcome> {
  const exportId = String(row._id);
  const keeper = progressKeeper(exportId, row.claim as string, control, row.progress ?? 0);
  try {
    const job = await loadJob(row, workDir, control.signal, (f) => keeper.report(f * 0.96));
    const result: JobResult = await (JOBS[row.kind ?? 'video'] ?? videoJob)(job);
    const stored = await store(row, result.files, control.signal, (f) => keeper.report(0.96 + 0.04 * f), uploaded);
    keeper.stop();
    const done = await endExport(exportId, 'ready', {
      ...stored, durationSec: Math.round(result.durationSec * 1000) / 1000, skipped: result.skipped, ...(result.loudness ? { loudness: result.loudness } : {}),
      ...(result.chapters ? { chapters: result.chapters } : {}), ...(typeof result.bookendAt === 'number' ? { bookendAt: result.bookendAt } : {}),
    }, row.claim);
    if (!done) { await deleteExportFiles(uploaded); return 'cancelled'; }
    logger.info('Export ready', { exportId, kind: row.kind, files: stored.files.length, sizeBytes: stored.sizeBytes, durationSec: result.durationSec, loudness: result.loudness });
    return 'ready';
  } finally {
    keeper.stop();
  }
}

/** Renders the export with this id when it is still wanted. Never throws. */
export async function runExport(exportId: string): Promise<RunOutcome> {
  const control = registerRun(exportId);
  if (!control) return 'skipped';
  const uploaded: string[] = [];
  const claim = randomUUID();
  let keepFolder = false;
  let claimed = false;
  try {
    const row = await claimExport(exportId, claim);
    if (!row) return 'skipped';
    claimed = true;
    if (!row.startedAt) await Export.updateOne({ _id: exportId }, { $set: { startedAt: new Date() } });
    const workDir = prepareWorkDir(exportId);
    const killed = await killLeftovers(workDir);
    if (killed) logger.warn('Stopped ffmpeg left by an earlier worker', { exportId, killed });
    return await render(row, control, workDir, uploaded);
  } catch (error) {
    await deleteExportFiles(uploaded);
    if (error instanceof CancelledError || control.signal.aborted || shuttingDown) {
      // Cancelled or deleted: the row already says so. A worker that is shutting down leaves the row and the folder for the next one.
      keepFolder = shuttingDown;
      return 'cancelled';
    }
    const message = error instanceof ExportError ? error.userMessage : GENERIC;
    logger.error('Export failed', { exportId, error: (error as Error).message, shown: message });
    await endExport(exportId, 'error', { error: message }, claim).catch(() => undefined);
    return 'error';
  } finally {
    unregisterRun(exportId);
    // A run that never held the export leaves the folder to the one that does.
    if (claimed && !keepFolder) removeWorkDir(exportId);
  }
}

let shuttingDown = false;
/** Called when the process is asked to stop: exports in flight keep their folder and their row, so the next worker continues them. */
export function noteShutdown(): void { shuttingDown = true; }
