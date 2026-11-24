import fs from 'fs';
import path from 'path';
import type { EditDoc } from '../../utils/editSchema';
import { logger } from '../../utils/logger';
import { CancelledError } from './ffmpegRun';
import { ExportError } from './inputs';
import { CaptureHung, LayerPage, type PageItem, type Rect } from './layerPage';
import { FRAMES_ORIGIN, killBrowserLeftovers, OverlayBrowser } from './overlayBrowser';
import { loadOverlayKit, sceneHasVideo, type OverlayKit } from './overlayKit';
import { prepareVideos, VideoFrames, type VideoInput } from './overlayMedia';
import { CHUNK_FRAMES, type Chunk } from './planChunks';
import { Transcript } from '../../models/Transcript';
import { captionRuns, overlayTracks, paintedRect, phasedRuns, planStretches, TRANSITION_FRAMES, withCaptions, type CaptionRun, type OverlayTrack, type Stretch } from './planOverlays';
import { FPS, type AudioCut, type Canvas } from './planTimeline';
import { namedWords, type SpeakerEntry } from '../../utils/speakerNames';

/**
 * Draws an export's added layers and captions chunk by chunk (the people are drawn by
 * planChunks.ts): for each chunk, the stretches of frames that look the same
 * (planOverlays.ts) are drawn once each by the editor's own components in the
 * headless browser and saved as transparent PNGs, with a list that holds each
 * one for exactly its number of frames. The chunk's ffmpeg command lays that
 * list over the people (planChunks.ts `chunkArgs`). A logo shown for two
 * hours is drawn once per chunk, not 216,000 times.
 *
 * What cannot be drawn as the editor shows it is reported by name in the
 * export's `skipped` (kept in the work folder, so an export picked up again
 * still reports what earlier chunks found):
 *   scene-video    a video inside a Scene source (the editor shows it on the
 *                  wall clock, so there is no frame to match)
 *   missing-media  an added image or video that could not be loaded
 *   web            a web page or widget that did not load in time
 */

export interface ChunkOverlay { list: string; rect: Rect; files: string[] }
export interface OverlayJob {
  tracks: OverlayTrack[];
  canvas: Canvas;
  kit: OverlayKit;
  videos: Map<string, VideoInput>;
  payload: unknown;
  workDir: string;
  signal: AbortSignal;
  browser: OverlayBrowser | null;
  /** Where the caption changes, over the whole edit (empty: no captions to draw). */
  captions: CaptionRun[];
  /** Layer pages not in use, kept open between chunks (a page load is the slow part of a chunk). */
  idle: LayerPage[];
  /** The frame rate of the export; absent for 30 (FPS). */
  fps?: number;
}
/** How an export that is not the whole edit at 30 fps draws its layers: its frame rate, and the frames [from, to) it is made of (planRange.ts). */
export interface OverlayOptions { fps?: number; window?: { from: number; to: number } }

const SKIPPED_FILE = 'skipped.json';
const BROWSER_MISSING = 'Added layers could not be drawn on this server. Try again later.';

/** What earlier chunks of this export reported as not drawn. */
export function readSkips(workDir: string): Set<string> {
  try { return new Set(JSON.parse(fs.readFileSync(path.join(workDir, SKIPPED_FILE), 'utf8')) as string[]); } catch { return new Set(); }
}

export function noteSkip(workDir: string, name: string): void {
  const all = readSkips(workDir);
  if (all.has(name)) return;
  all.add(name);
  fs.writeFileSync(path.join(workDir, SKIPPED_FILE), JSON.stringify([...all]));
}

/** Where each source's words go on the source axis: a take's id and where it starts (utils/editSchema.ts SOURCE_STRIDE). */
export type WordSources = ReadonlyArray<{ key: string; at: number }>;

/** The words for captions (each source's transcript, with corrections) on the source axis, in its order; none without a transcript. */
async function captionWords(from: WordSources): Promise<Array<{ start: number; end: number; text: string; speaker?: string }>> {
  const out: Array<{ start: number; end: number; text: string; speaker?: string }> = [];
  for (const { key, at } of [...from].sort((a, b) => a.at - b.at)) {
    if (!/^[0-9a-f]{24}$/i.test(key)) continue;
    const t = await Transcript.findOne({ recordingId: key }).select('words speakers').lean<{ words?: Array<{ start: number; end: number; text: string; speaker?: string }>; speakers?: SpeakerEntry[] }>();
    // Speakers as the owner named and merged them (merged people read as one voice: no caption break between them).
    for (const w of namedWords(t?.words ?? [], t?.speakers)) out.push({ start: w.start + at, end: w.end + at, text: w.text, ...(w.speaker ? { speaker: w.speaker } : {}) });
  }
  return out;
}

/** Asks the layer page, a chunk at a time, what the caption looks like on every frame of the edit. */
async function planCaptions(job: OverlayJob, totalFrames: number, first = 0): Promise<CaptionRun[]> {
  const { page } = await takePage(job);
  try {
    const runs: CaptionRun[] = [];
    for (let from = first; from < totalFrames; from += CHUNK_FRAMES) {
      if (job.signal.aborted) throw new CancelledError();
      const add = captionRuns(await page.captionKeys(from, Math.min(CHUNK_FRAMES, totalFrames - from)), from);
      const last = runs[runs.length - 1];
      if (last && add[0] && last.key === add[0].key && last.to === add[0].from) { last.to = add[0].to; add.shift(); }
      runs.push(...add);
    }
    job.idle.push(page);
    return runs;
  } catch (error) {
    await page.close();
    throw error;
  }
}

/** Everything needed to draw the edit's overlays and captions, or null when nothing is ever drawn. */
export async function prepareOverlayJob(doc: EditDoc, userId: string, wordsFrom: string | WordSources, cuts: AudioCut[], canvas: Canvas, workDir: string, signal: AbortSignal, opts: OverlayOptions = {}): Promise<OverlayJob | null> {
  const words = doc.captions.on ? await captionWords(typeof wordsFrom === 'string' ? [{ key: wordsFrom, at: 0 }] : wordsFrom) : [];
  if (doc.overlays.length === 0 && words.length === 0) return null;
  const kit = await loadOverlayKit(userId);
  const fps = opts.fps ?? FPS;
  const win = opts.window;
  // A range export draws only what is on screen inside it; frames keep their place in the whole edit.
  const tracks = overlayTracks(doc, cuts, kit.scenes, fps).filter((t) => !win || t.runs.some((r) => r.to > win.from && r.from < win.to));
  if (tracks.length === 0 && words.length === 0) return null;
  if (tracks.some((t) => sceneHasVideo(t.overlay.layer, kit.scenes))) noteSkip(workDir, 'scene-video');
  const { videos, failed } = await prepareVideos(tracks, kit.logo, { workDir, signal });
  if (failed) noteSkip(workDir, 'missing-media');
  const killed = await killBrowserLeftovers(workDir);
  if (killed) logger.warn('Stopped a browser left by an earlier worker', { workDir, killed });
  const payload = {
    format: doc.format, canvas: { w: canvas.w, h: canvas.h }, overlays: tracks.map((t) => t.overlay), setups: kit.setups, brands: kit.brands,
    ...(words.length ? { captions: { settings: doc.captions, words, clips: doc.clips, ...(fps !== FPS ? { fps } : {}) } } : {}),
  };
  const job: OverlayJob = { tracks, canvas, kit, videos, payload, workDir, signal, browser: null, captions: [], idle: [], ...(fps !== FPS ? { fps } : {}) };
  if (words.length) job.captions = phasedRuns(await planCaptions(job, win ? win.to : cuts.reduce((sum, c) => sum + c.frames, 0), win?.from ?? 0));
  return tracks.length || job.captions.length ? job : (await closeOverlayJob(job), null);
}

async function browserOf(job: OverlayJob): Promise<OverlayBrowser> {
  if (job.browser?.alive) return job.browser;
  job.idle = [];
  try {
    job.browser = await OverlayBrowser.open(job.workDir, job.signal);
    return job.browser;
  } catch (error) {
    if (job.signal.aborted) throw new CancelledError();
    throw new ExportError(BROWSER_MISSING, `Export browser did not start: ${(error as Error).message}`);
  }
}

export async function closeOverlayJob(job: OverlayJob | null): Promise<void> {
  if (!job) return;
  job.idle = [];
  await job.browser?.close();
}

/** A layer page for one chunk: an idle one when there is one, else a new one. */
async function takePage(job: OverlayJob): Promise<{ browser: OverlayBrowser; page: LayerPage }> {
  const browser = await browserOf(job);
  const page = job.idle.pop() ?? await LayerPage.open(browser, job.canvas, job.payload);
  return { browser, page };
}

/** The items the page draws on a stretch, with video frames decoded for it. */
async function itemsOf(job: OverlayJob, s: Stretch, frames: Map<string, VideoFrames>, chunkEnd: number): Promise<PageItem[]> {
  const out: PageItem[] = [];
  for (const it of s.items) {
    const t = job.tracks.find((x) => x.index === it.index) as OverlayTrack;
    const item: PageItem = { id: it.id, run: it.run, tenths: it.tenths, clockMs: it.clockMs, ...(it.anim ? { anim: it.anim } : {}) };
    if (t.motion === 'live') item.live = { liveMs: it.liveMs };
    const vf = frames.get(it.id);
    if (vf) item.frameSrc = `${FRAMES_ORIGIN}/${await vf.frameAt(s.startFrame, chunkEnd)}`;
    out.push(item);
  }
  return out;
}

const timeVarying = (job: OverlayJob, s: Stretch): boolean => s.items.some((it) => job.tracks.find((t) => t.index === it.index)?.motion !== 'static' && job.tracks.find((t) => t.index === it.index)?.motion !== 'tenths');

function reportLate(job: OverlayJob, late: string[]): void {
  if (late.some((l) => l.startsWith('frame'))) noteSkip(job.workDir, 'web');
  if (late.some((l) => l.startsWith('image'))) noteSkip(job.workDir, 'missing-media');
  if (late.length) logger.warn('Export layer drawn before everything loaded', { late: late.slice(0, 5) });
}

/** Draws every stretch of a chunk to PNG files and writes the list that holds each for its frames. */
async function drawChunk(job: OverlayJob, chunk: Chunk, stretches: Stretch[], rect: Rect, onFrames: (n: number) => void): Promise<ChunkOverlay> {
  const tag = `c${String(chunk.index).padStart(5, '0')}`;
  const inChunk = job.tracks.filter((t) => t.runs.some((r) => r.to > chunk.startFrame && r.from < chunk.startFrame + chunk.frames));
  const frames = new Map<string, VideoFrames>();
  for (const t of inChunk) {
    const v = job.videos.get(t.overlay.id);
    if (v) frames.set(t.overlay.id, new VideoFrames(t, v, job.canvas, `${tag}_o${t.index}`, { workDir: job.workDir, signal: job.signal }));
  }
  const { browser, page } = await takePage(job);
  let reuse = false;
  const files: string[] = [];
  const seen = new Map<string, string>();
  const entries: Array<{ file: string; frames: number }> = [];
  let done = 0;
  const startedAt = Date.now();
  try {
    for (const s of stretches) {
      if (job.signal.aborted) throw new CancelledError();
      let file = timeVarying(job, s) ? undefined : seen.get(s.key);
      if (!file) {
        const fps = job.fps ?? FPS;
        const caption = s.caption ? { at: s.startFrame / fps, fadeMs: ((s.captionPhase ?? TRANSITION_FRAMES) * 1000) / fps } : null;
        const drawn = await page.draw(await itemsOf(job, s, frames, chunk.startFrame + chunk.frames), rect, caption);
        reportLate(job, drawn.late);
        file = path.join(job.workDir, `ov_${tag}_${files.length}.png`);
        fs.writeFileSync(file, drawn.png);
        files.push(file);
        seen.set(s.key, file);
      }
      entries.push({ file, frames: s.frames });
      done += s.frames;
      onFrames(done);
    }
    reuse = true;
  } catch (error) {
    // A page that stopped painting is not used again: the chunk is tried once more in a new browser.
    if (error instanceof CaptureHung) await browser.close();
    throw error;
  } finally {
    // A page that finished its chunk is cleared and kept; one that failed is closed.
    if (reuse && browser.alive && await page.reset()) job.idle.push(page);
    else await page.close();
    for (const f of frames.values()) f.drop();
  }
  for (const failure of browser.failures) noteSkip(job.workDir, failure === 'web' ? 'web' : 'missing-media');
  logger.info('Export layer drawn', { chunk: chunk.index, frames: chunk.frames, drawn: files.length, ms: Date.now() - startedAt });
  return { list: writeList(job, tag, entries), rect, files };
}

/**
 * The concat list: each drawn PNG for its number of frames (the last one listed twice, as the concat demuxer needs).
 * `option framerate 30` puts every image on the 30 fps time base: without it the image demuxer counts in 1/25 s and,
 * measured on a 3600-frame chunk of short stretches, 65 frames landed one frame off; with it, none.
 */
function writeList(job: OverlayJob, tag: string, entries: Array<{ file: string; frames: number }>): string {
  const quote = (f: string) => `'${f.replace(/'/g, "'\\''")}'`;
  const fps = job.fps ?? FPS;
  const item = (file: string) => `file ${quote(file)}\noption framerate ${fps}`;
  const text = `ffconcat version 1.0\n${entries.map((e) => `${item(e.file)}\nduration ${(e.frames / fps).toFixed(6)}`).join('\n')}\n${item(entries[entries.length - 1].file)}\n`;
  const out = path.join(job.workDir, `ov_${tag}.txt`);
  fs.writeFileSync(out, text);
  return out;
}

/**
 * The overlay layer of one chunk, or null when nothing is on screen in it.
 * `onFrames`: frames of the chunk drawn so far.
 */
export async function overlayForChunk(job: OverlayJob, chunk: Chunk, onFrames: (n: number) => void): Promise<ChunkOverlay | null> {
  const stretches = withCaptions(planStretches(job.tracks, chunk.startFrame, chunk.frames), job.captions);
  const captioned = stretches.some((st) => st.caption);
  if (!captioned && stretches.every((st) => st.items.length === 0)) return null;
  const shown = new Set(stretches.flatMap((st) => st.items.map((it) => it.index)));
  // A caption can sit anywhere its look puts it, so a captioned chunk is drawn over the whole canvas.
  const drawnTracks = job.tracks.filter((t) => shown.has(t.index));
  const rect = captioned ? { x: 0, y: 0, w: job.canvas.w, h: job.canvas.h } : paintedRect(drawnTracks.map((t) => t.overlay.layer), job.canvas, drawnTracks.map((t) => t.overlay));
  if (!rect) return null;
  return drawChunk(job, chunk, stretches, rect, onFrames);
}

/** Removes a chunk's drawn files once the chunk is rendered (or failed). */
export function dropChunkOverlay(o: Pick<ChunkOverlay, 'list' | 'files'> | null): void {
  if (!o) return;
  for (const f of [...o.files, o.list]) fs.rmSync(f, { force: true });
}
