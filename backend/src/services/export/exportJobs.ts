import fs from 'fs';
import path from 'path';
import { env } from '../../config/env';
import type { EditSource, SourcePerson } from '../editSource';
import type { EditDoc } from '../../utils/editSchema';
import { ExportError, prepareInputs, prepareSounds, type InputRole, type PreparedInput } from './inputs';
import { AUDIO_EXT, AUDIO_MIME, plannedSounds, quietRanges, sliceCuts, type AudioFormat } from './planAudio';
import { planChunks, type Encoder } from './planChunks';
import { cutsOfSource, FPS, frameCuts, planSolo, planTimeline, samplesPerFrame, soundTrackOf, type AudioCut, type PlanSource, type Resolution, type Voice } from './planTimeline';
import { rangeWindow, stillWindow, windowCuts, windowCurve, windowJoins, windowSegments, windowSounds, windowTracks, type FrameWindow } from './planRange';
import { fileChapters, type TakeChapter } from './planChapters';
import { addChapters, addSubtitles, gifFrom, stillFrom } from './renderExtras';
import { srtOf, trackLanguage, vttOf, windowCues } from '../../utils/subtitleFile';
import type { SubtitleOptions } from './exportOptions';
import { GIF_MAX_SEC } from './exportOptions';
import type { GainPoint } from '../../utils/clipGain';
import { mixAudio, slicePerson, type Loudness } from './renderAudio';
import { audioJoins, framedTransitions, type AudioJoin } from './planTransitions';
import { voiceInput } from './cleanVoices';
import { steadyInputs } from './steadyInputs';
import { clipCurve } from './planClipAudio';
import { detachedVoices, shapeVoice } from './renderClipAudio';
import { voiceFxOf } from './renderVoiceFx';
import { BackgroundJob, docHasBackground } from './backgroundMasks';
import { resolveLooks } from './lookFilter';
import { assertVideo, joinVideo, renderChunks } from './renderVideo';
import { addEndCard } from './endCard';
import { loadOverlayKit } from './overlayKit';
import { overlaySounds, prepareVideos, type VideoInput } from './overlayMedia';
import { overlayTracks, type OverlayTrack } from './planOverlays';
import { fourKGate } from './fourK';
import { containerOf, encoderFor, isProCodec, mimeOf, subtitleCodecOf, type Codec, type Quality } from './codecs';
import { bookendAudio, bookendsFor, bookendVideo, fetchBookends } from './bookends';
import { shiftChapters, shiftCues, soundOnlyNote, type BookendPlan, type ResolvedBookends } from '../../utils/bookendRules';
import { closeOverlayJob, dropChunkOverlay, overlayForChunk, prepareOverlayJob, readSkips } from './renderOverlays';

/**
 * The three kinds of export, each from a document and its take to finished
 * local files: the composed video, the mixed audio, and one edited file per
 * person. Uploading and the export's state are the caller's (runExport.ts).
 */

export type Report = (fraction: number) => void;
export interface JobEnv {
  doc: EditDoc; source: EditSource; name: string; workDir: string; signal: AbortSignal; report: Report;
  /** The edit's take and every added source it plays from (planTimeline.ts planSources); the take is first. */
  sources: PlanSource[];
  resolution: Resolution; audioFormat: AudioFormat;
  /** The edit's owner: their setups and brand style the added layers. */
  userId: string;
  /** The frame rate the export is made at (30 for every export made before it could be chosen). */
  fps?: number;
  /** Only this stretch of the edit, EDITED seconds (video, audio, GIF). */
  range?: { from: number; to: number };
  /** A still frame: the frame showing at this EDITED time. */
  at?: number;
  /** A GIF's width in pixels. */
  gifWidth?: number;
  /** The take's chapters, to write into the file (MP4, M4A, MP3). */
  chapters?: TakeChapter[];
  /** Captions as files (exportOptions.ts): SRT and VTT next to the file, a subtitle track inside the MP4. */
  subtitles?: SubtitleOptions;
  /** "Made with Cue" end card (endCard.ts): Free plans, and paid plans that keep the badge; the site shown under the words. */
  endCard?: { site: string };
  /** A timeline for another editor (timelineJob.ts): which file, and whether the original media is copied into the export. */
  timelineFormat?: 'fcpxml' | 'xml';
  withMedia?: boolean;
  /** A video's codec and quality (codecs.ts); absent: H.264, standard. */
  codec?: Codec;
  quality?: Quality;
  /** The show's intro and outro (utils/bookendRules.ts), whole audio and video exports only. */
  bookends?: ResolvedBookends;
}
export interface LocalFile { path: string; name: string; contentType: string; personId?: string }
/** `chapters`: what was written into the file, EDITED seconds of the file. */
export interface JobResult { files: LocalFile[]; durationSec: number; skipped: string[]; loudness?: Loudness; chapters?: Array<{ start: number; title: string }>; bookendAt?: number }

const span = (report: Report, from: number, to: number): Report => (f) => report(from + (to - from) * Math.min(1, Math.max(0, f)));
const fileName = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Export';
const NO_PICTURE = 'This take has no picture. Export it as audio instead.';
const NOTHING = 'This edit has nothing in it to export.';
const EMPTY_RANGE = 'The part you chose is shorter than one frame. Choose a longer part.';
const GIF_TOO_LONG = 'A GIF can be up to 15 seconds. Choose a shorter part.';
/** "12m05s" for a still frame's file name. */
const clockName = (sec: number) => { const s = Math.floor(sec); return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`; };

/** Each voice's edited sound as a raw file in the work folder. A file already there (an export picked up again) is kept. */
async function sliceVoices(voices: Voice[], cuts: AudioCut[], totalSamples: number, inputs: Map<string, PreparedInput>, e: JobEnv, report: Report, joins: AudioJoin[], level?: GainPoint[]) {
  const out: Array<{ path: string; channels: number; gain: number; personId: string }> = [];
  const fps = e.fps ?? FPS;
  // Clip volume and fades (planClipAudio.ts): one level curve every voice is multiplied by, when some clip has them.
  const curve = level ?? clipCurve(e.doc, fps);
  for (const [i, v] of voices.entries()) {
    // Sound clean-up (cleanVoices.ts): the cleaned copy of this person's sound when the edit asks for it.
    const input = await voiceInput(v.trackId, v.personId, inputs, e);
    const channels = Math.min(2, Math.max(1, input.probe.audio?.channels ?? 1));
    // A person can be in several sources: each source's sound of them is its own file, silent where another source plays.
    const file = path.join(e.workDir, `voice_${v.source}_${v.personId}.pcm`);
    if (!fs.existsSync(file)) {
      // Their voice EQ and gate (renderVoiceFx.ts), then the clip level curve, each a pass over the raw file.
      const fx = voiceFxOf(e.doc, v.personId);
      const raw = curve.length || fx ? `${file}.cut` : file;
      if (!fs.existsSync(raw)) await slicePerson(input.input, channels, sliceCuts(cutsOfSource(cuts, v.source), fps), totalSamples, raw, e, span(report, i / voices.length, (i + 1) / voices.length), input.probe.audio?.leadSec ?? 0, joins);
      if (raw !== file) await shapeVoice(raw, file, channels, fx, curve, e);
    }
    out.push({ path: file, channels, gain: v.gain, personId: v.personId });
  }
  report(1);
  return out;
}

/**
 * The mixed sound of the edit, encoded to `format`. The people's raw sound
 * files are removed as soon as the mix is made (they are the largest things in
 * the work folder), and a mix that is already there (an export picked up
 * again) is kept.
 */
async function makeMix(e: JobEnv, plan: ReturnType<typeof planTimeline>, inputs: Map<string, PreparedInput>, format: AudioFormat, outPath: string, report: Report, w?: FrameWindow): Promise<Loudness | undefined> {
  const note = `${outPath}.json`;
  if (fs.existsSync(outPath) && fs.existsSync(note)) {
    report(1);
    return (JSON.parse(fs.readFileSync(note, 'utf8')) as { loudness?: Loudness }).loudness;
  }
  const fps = plan.fps ?? FPS;
  // Part of the edit (planRange.ts): the sound of its frames alone, everything placed on edited time moved to its start.
  const part = w && (w.from > 0 || w.to < plan.totalFrames) ? w : null;
  const fromSec = part ? part.from / fps : 0;
  const durationSec = part ? (part.to - part.from) / fps : plan.durationSec;
  const totalSamples = Math.round(durationSec * fps) * samplesPerFrame(fps);
  const doc = part ? { ...e.doc, sounds: windowSounds(e.doc.sounds, fromSec, fromSec + durationSec) } : e.doc;
  const env: JobEnv = { ...e, doc };
  const cuts = part ? windowCuts(plan.cuts, part, fps) : plan.cuts;
  const joins = part ? windowJoins(plan.joins, part, fps) : plan.joins;
  const level = part ? windowCurve(clipCurve(e.doc, fps), fromSec, fromSec + durationSec) : undefined;
  // Detached clip sounds join as more voices of their people (renderClipAudio.ts).
  const voices = [...await sliceVoices(plan.voices, cuts, totalSamples, inputs, env, span(report, 0, 0.5), joins, level), ...await detachedVoices(plan.voices, totalSamples, inputs, env)];
  const added = await prepareSounds(plannedSounds(doc, durationSec), e.workDir, e.signal);
  // Video overlays are heard too: each one's sound, placed on the edit, joins the mix after the added sounds.
  const media = await videoOverlays(e, plan.cuts, fps);
  const tracks = media && part ? windowTracks(media.tracks, part, fps) : media?.tracks ?? [];
  const sounds = [...added, ...(media ? await overlaySounds(tracks, media.videos, totalSamples, added.length, e) : [])];
  const mixing = path.join(e.workDir, `mixing.${AUDIO_EXT[format]}`);
  // Each person's pan (utils/mix.ts) joins the mix; separate tracks (personFiles) stay as recorded.
  const panned = voices.map((v) => ({ ...v, pan: e.doc.people[v.personId]?.mix?.pan }));
  const loudness = await mixAudio({ voices: panned, sounds, totalSamples, quiet: quietRanges(doc, durationSec), loudness: e.doc.audio.loudness, duckDb: e.doc.audio.duckDb, format, outPath: mixing }, e, span(report, 0.5, 1));
  fs.renameSync(mixing, outPath);
  fs.writeFileSync(note, JSON.stringify({ loudness }));
  for (const v of voices) fs.rmSync(v.path, { force: true });
  return loudness;
}

/** The edit's video overlays that are on screen, with their files (no browser needed: sound only). */
async function videoOverlays(e: JobEnv, cuts: AudioCut[], fps: number = FPS): Promise<{ tracks: OverlayTrack[]; videos: Map<string, VideoInput> } | null> {
  if (!e.doc.overlays.some((o) => o.layer.type === 'video' && o.layer.visible)) return null;
  const kit = await loadOverlayKit(e.userId);
  const tracks = overlayTracks(e.doc, cuts, kit.scenes, fps).filter((t) => t.overlay.layer.type === 'video');
  return { tracks, videos: (await prepareVideos(tracks, kit.logo, e)).videos };
}

const soundInputs = (voices: Voice[]): Array<{ trackId: string; role: InputRole }> => voices.map((v) => ({ trackId: v.trackId, role: 'sound' as const }));

/** The frames of the whole edit this export makes: all of them, a range, or the frame at the playhead. */
function windowOf(e: JobEnv, totalFrames: number): FrameWindow {
  const fps = e.fps ?? FPS;
  const w = e.at !== undefined ? stillWindow(totalFrames, e.at, fps) : e.range ? rangeWindow(totalFrames, e.range.from, e.range.to, fps) : { from: 0, to: totalFrames };
  if (!w) throw new ExportError(EMPTY_RANGE);
  return w;
}
const isWhole = (w: FrameWindow, totalFrames: number) => w.from === 0 && w.to === totalFrames;

/** The chapters to write into the file: the take's, where they play in the export (planChapters.ts). */
function chaptersOf(e: JobEnv, plan: { totalFrames: number; durationSec: number }, w: FrameWindow) {
  if (!e.chapters?.length) return [];
  const fps = e.fps ?? FPS;
  return fileChapters(e.doc, e.chapters, plan.durationSec, fps, isWhole(w, plan.totalFrames) ? undefined : { from: w.from / fps, to: w.to / fps });
}
const chapterNote = (chapters: Array<{ start: number; title: string }>) => (chapters.length ? { chapters: chapters.map((c) => ({ start: c.start, title: c.title })) } : {});

interface PictureOptions { withSound: boolean; resolution: Resolution; file: string; encoder?: Encoder; endCard?: { site: string } }

/** The codec the picture is made in: the encoder's own, H.264 when none is given. */
const codecOfPicture = (o: PictureOptions): Codec => o.encoder?.codec ?? 'h264';

/** The composed picture of the export's frames (with its sound when asked), joined and checked, in the work folder. */
async function renderPicture(job: JobEnv, o: PictureOptions) {
  // Looks are written as .cube files for lut3d first (lookFilter.ts).
  const e: JobEnv = { ...job, doc: await resolveLooks(job.doc, job.userId, job.workDir) };
  const fps = e.fps ?? FPS;
  const sharp = o.resolution === '4k' ? fourKGate(e.sources, e.doc) : null;
  if (sharp && !sharp.ok) throw new ExportError(sharp.why);
  const plan = planTimeline(e.doc, e.sources, o.resolution, fps);
  if (plan.totalFrames === 0) throw new ExportError(NOTHING);
  const tiles = plan.segments.flatMap((s) => s.tiles).filter((t) => t.trackId);
  if (tiles.length === 0) throw new ExportError(NO_PICTURE);
  const w = windowOf(e, plan.totalFrames);
  const whole = isWhole(w, plan.totalFrames);
  const segments = whole ? plan.segments : windowSegments(plan.segments, w, fps);
  const drawn = whole ? tiles : segments.flatMap((s) => s.tiles).filter((t) => t.trackId);
  const wanted = [...drawn.map((t) => ({ trackId: t.trackId as string, role: (t.kind === 'screen' ? 'screen' : 'picture') as InputRole })), ...(o.withSound ? soundInputs(plan.voices) : [])];
  const inputs = await prepareInputs(wanted, e.workDir, e.signal, span(e.report, 0, 0.04));
  const audioPath = o.withSound ? path.join(e.workDir, 'mix.m4a') : null;
  const loudness = audioPath ? await makeMix(e, plan, inputs, 'm4a', audioPath, span(e.report, 0.04, 0.14), w) : undefined;
  // Steady picture: tiles that ask for it read the steadied copy (steadyInputs.ts); background masks are made from it too.
  const steady = await steadyInputs(drawn, inputs, e);
  const backgrounds = docHasBackground(e.doc) ? new BackgroundJob({ workDir: e.workDir, signal: e.signal, inputFor: (id) => steady.get(id) ?? (inputs.get(id) as PreparedInput).input }) : null;
  const layers = await prepareOverlayJob(e.doc, e.userId, e.sources.map((s) => ({ key: s.key, at: s.at })), plan.cuts, plan.canvas, e.workDir, e.signal, { fps, ...(whole ? {} : { window: w }) });
  try {
    const parts = await renderChunks({
      name: 'v', chunks: planChunks(segments, undefined, undefined, fps), canvas: plan.canvas, concurrency: env.EXPORT_CHUNK_CONCURRENCY,
      inputFor: (id) => steady.get(id) ?? (inputs.get(id) as PreparedInput).input, heightOf: (id) => inputs.get(id)?.probe.video?.height, ...(o.encoder ? { encoder: o.encoder } : {}),
      ...(backgrounds ? { background: { prepare: (chunk) => backgrounds.prepare(chunk), drop: (files) => backgrounds.drop(files) } } : {}),
      ...(layers ? { overlay: { prepare: (chunk, onFrames) => overlayForChunk(layers, chunk, onFrames), drop: dropChunkOverlay } } : {}),
    }, e, span(e.report, 0.14, 0.92));
    await closeOverlayJob(layers);
    const out = path.join(e.workDir, o.file);
    const card = o.endCard ? await addEndCard({ canvas: plan.canvas, fps, encoder: o.encoder, site: o.endCard.site, audioPath, pictureFrames: w.to - w.from }, e) : null;
    await joinVideo(card ? [...parts, card.part] : parts, card ? card.audioPath : audioPath, out, e, span(e.report, 0.92, 0.95), fps, codecOfPicture(o));
    const checked = await assertVideo(out, w.to - w.from + (card?.frames ?? 0), plan.canvas, Boolean(audioPath), fps);
    return { out, plan, w, checked, skipped: [...plan.skipped, ...readSkips(e.workDir)], ...(loudness ? { loudness } : {}) };
  } finally {
    await closeOverlayJob(layers);
    await backgrounds?.close();
  }
}

/**
 * The captions of the export's frames (the editor's cues cut to the part exported and to the file's
 * length): written into the MP4 as a subtitle track when asked, and returned as SRT and VTT files to
 * store next to it when asked. None when the part has no captions.
 */
async function captionFiles(e: JobEnv, w: FrameWindow, durationSec: number, mp4: string | null, codec: Codec = 'h264', shift = 0): Promise<LocalFile[]> {
  const s = e.subtitles;
  if (!s) return [];
  const fps = e.fps ?? FPS;
  // After an intro the captions start where the edit starts in the file.
  const cues = shiftCues(windowCues(s.cues, w.from / fps, Math.min(w.to / fps, w.from / fps + durationSec)), shift);
  if (cues.length === 0) return [];
  if (s.track && mp4) await addSubtitles(mp4, srtOf(cues), trackLanguage(s.language), e, subtitleCodecOf(codec), containerOf(codec));
  if (!s.sidecar) return [];
  const files: LocalFile[] = [];
  for (const [ext, text, contentType] of [['srt', srtOf(cues), 'application/x-subrip'], ['vtt', vttOf(cues), 'text/vtt']] as const) {
    const out = path.join(e.workDir, `captions.${ext}`);
    fs.writeFileSync(out, text);
    files.push({ path: out, name: `${fileName(e.name)}.${ext}`, contentType });
  }
  return files;
}

/** The finished video in the codec and quality asked for (codecs.ts): H.264 MP4, HEVC MP4, ProRes MOV or VP9 WebM. */
export async function videoJob(e: JobEnv): Promise<JobResult> {
  const codec = e.codec ?? 'h264';
  const ext = containerOf(codec);
  const encoder = e.codec || e.quality ? { encoder: encoderFor(codec, e.quality) } : {};
  const r = await renderPicture(e, { withSound: true, resolution: e.resolution, file: `export.${ext}`, ...encoder, ...(e.endCard ? { endCard: e.endCard } : {}) });
  const b = bookendsFor(e.bookends, true);
  const note = soundOnlyNote(e.bookends);
  const done = b ? await videoBookends(e, r, b, codec, ext) : { out: r.out, durationSec: r.checked.durationSec, loudness: r.loudness, plan: null };
  const chapters = done.plan ? shiftChapters(chaptersOf(e, r.plan, r.w), done.plan) : chaptersOf(e, r.plan, r.w);
  await addChapters(done.out, chapters, ext, e);
  const captions = await captionFiles(e, r.w, r.checked.durationSec, done.out, codec, done.plan?.mainAt ?? 0);
  return {
    files: [{ path: done.out, name: `${fileName(e.name)}.${ext}`, contentType: mimeOf(codec) }, ...captions], durationSec: done.durationSec, skipped: [...r.skipped, ...(note ? [note] : [])],
    ...(done.loudness ? { loudness: done.loudness } : {}), ...chapterNote(chapters), ...(done.plan ? { bookendAt: done.plan.mainAt } : {}),
  };
}

/** The finished video with the show's video intro and outro joined on (bookends.ts), levelled to the edit's loudness again. */
async function videoBookends(e: JobEnv, r: { out: string; checked: { frames: number }; plan: { canvas: { w: number; h: number } } }, b: ResolvedBookends, codec: Codec, ext: string) {
  const fps = e.fps ?? FPS;
  const inputs = await fetchBookends(b, e.workDir, e.signal);
  const out = path.join(e.workDir, `final.${ext}`);
  const v = await bookendVideo({ mainPath: r.out, mainFrames: r.checked.frames, fps, canvas: r.plan.canvas, inputs, b, codec, encoder: encoderFor(codec, e.quality), loudness: e.doc.audio.loudness, workDir: e.workDir, outPath: out }, e);
  fs.rmSync(r.out, { force: true });
  return { out, durationSec: v.frames / fps, loudness: v.loudness, plan: v.plan };
}

/** Near-lossless, so the PNG holds what the renderer drew and not the video encoder's blur. */
const STILL_ENCODER: Encoder = { crf: 0, preset: 'veryfast' };

/** The frame at the playhead as a PNG at the export's full size, drawn by the same pipeline as a video. */
export async function stillJob(e: JobEnv): Promise<JobResult> {
  const r = await renderPicture(e, { withSound: false, resolution: e.resolution, file: 'still.mp4', encoder: STILL_ENCODER });
  const out = path.join(e.workDir, 'still.png');
  await stillFrom(r.out, out, e);
  const fps = e.fps ?? FPS;
  const stamp = clockName(r.w.from / fps);
  return { files: [{ path: out, name: `${fileName(`${e.name} ${stamp}`)}.png`, contentType: 'image/png' }], durationSec: 0, skipped: r.skipped };
}

/** Part of the edit as a looping GIF, at its own frame rate and width, with no sound. */
export async function gifJob(e: JobEnv): Promise<JobResult> {
  const r = await renderPicture(e, { withSound: false, resolution: '720p', file: 'gif.mp4' });
  const fps = e.fps ?? FPS;
  if ((r.w.to - r.w.from) / fps > GIF_MAX_SEC + 0.5 / fps) throw new ExportError(GIF_TOO_LONG);
  const out = path.join(e.workDir, 'export.gif');
  await gifFrom(r.out, out, Math.min(r.plan.canvas.w, e.gifWidth ?? 480), e);
  return { files: [{ path: out, name: `${fileName(e.name)}.gif`, contentType: 'image/gif' }], durationSec: (r.w.to - r.w.from) / fps, skipped: r.skipped };
}

export async function audioJob(e: JobEnv): Promise<JobResult> {
  const fps = e.fps ?? FPS;
  const plan = planTimeline(e.doc, e.sources, '720p', fps);
  if (plan.totalFrames === 0) throw new ExportError(NOTHING);
  const w = windowOf(e, plan.totalFrames);
  const inputs = await prepareInputs(soundInputs(plan.voices), e.workDir, e.signal, span(e.report, 0, 0.1));
  const out = path.join(e.workDir, `export.${AUDIO_EXT[e.audioFormat]}`);
  const b = bookendsFor(e.bookends, false);
  // With an intro or outro the edit is mixed to WAV first, so the finished file is encoded once.
  const main = b ? path.join(e.workDir, 'main.wav') : out;
  let loudness = await makeMix(e, plan, inputs, b ? 'wav' : e.audioFormat, main, span(e.report, 0.1, b ? 0.7 : 0.95), w);
  let durationSec = (w.to - w.from) / fps;
  let placed: BookendPlan | null = null;
  if (b) {
    const r = await bookendAudio({ mainPath: main, mainSec: durationSec, inputs: await fetchBookends(b, e.workDir, e.signal), b, overlap: true, loudness: e.doc.audio.loudness, format: e.audioFormat, outPath: out }, e, span(e.report, 0.7, 0.95));
    fs.rmSync(main, { force: true });
    loudness = r.loudness;
    placed = r.plan;
    durationSec = r.plan.totalSec;
  }
  const own = e.audioFormat === 'wav' ? [] : chaptersOf(e, plan, w);
  const chapters = placed ? shiftChapters(own, placed) : own;
  if (e.audioFormat !== 'wav') await addChapters(out, chapters, e.audioFormat, e);
  const captions = await captionFiles(e, w, (w.to - w.from) / fps, null, 'h264', placed?.mainAt ?? 0);
  // Overlays and captions are only ever seen; video overlays' sound is in the mix.
  const skipped = plan.skipped;
  return {
    files: [{ path: out, name: `${fileName(e.name)}.${AUDIO_EXT[e.audioFormat]}`, contentType: AUDIO_MIME[e.audioFormat] }, ...captions], durationSec, skipped,
    ...(loudness ? { loudness } : {}), ...chapterNote(chapters), ...(placed ? { bookendAt: placed.mainAt } : {}),
  };
}

interface PersonWork { person: SourcePerson; source: string; label: string; steps: number }

/**
 * One person's files: their camera with their sound (MP4), or their sound alone (WAV), and their shared screen (MP4).
 * No mix, no loudness change, no layout. In ProRes or DNxHR (rec-pro-codecs) the pictures are MOV with PCM sound,
 * made from a WAV of the person's sound, so the sound is never AAC on the way.
 */
async function personFiles(e: JobEnv, w: PersonWork, cuts: AudioCut[], inputs: Map<string, PreparedInput>, report: Report): Promise<LocalFile[]> {
  const { person: p, label } = w;
  const files: LocalFile[] = [];
  const totalFrames = cuts.reduce((sum, c) => sum + c.frames, 0);
  const fps = e.fps ?? FPS;
  const spf = samplesPerFrame(fps);
  const soundId = soundTrackOf(p);
  const codec: Codec = e.codec ?? 'h264';
  const pro = isProCodec(codec);
  let step = 0;
  const next = (weight: number): Report => { const r = span(report, step / w.steps, (step + weight) / w.steps); step += weight; return r; };
  let soundPath: string | null = null;
  if (soundId) {
    const voice: Voice = { personId: p.id, name: p.name, trackId: soundId, gain: 1, source: w.source };
    const [sliced] = await sliceVoices([voice], cuts, totalFrames * spf, inputs, e, () => undefined, audioJoins(framedTransitions(e.doc, e.sources, cuts, fps), fps));
    // Their part of any detached clip sound, where it was moved to: the track follows the edit's timing.
    const detached = await detachedVoices([voice], totalFrames * spf, inputs, e);
    const format: AudioFormat = p.video && !pro ? 'm4a' : 'wav';
    soundPath = path.join(e.workDir, `track_${w.source}_${p.id}.${AUDIO_EXT[format]}`);
    await mixAudio({ voices: [sliced, ...detached], sounds: [], totalSamples: totalFrames * spf, loudness: 'raw', format, outPath: soundPath }, e, next(1));
    for (const d of [sliced, ...detached]) fs.rmSync(d.path, { force: true });
    if (!p.video) files.push({ path: soundPath, name: `${label}.wav`, contentType: 'audio/wav', personId: p.id });
  }
  for (const [kind, media] of [['camera', p.video], ['screen', p.screen]] as const) {
    if (!media) continue;
    const plan = planSolo(e.doc, media.trackId, inputs.get(media.trackId)?.probe.video ?? {}, p.id, e.sources, w.source, fps);
    const name = `t_${w.source}_${p.id}_${kind}`;
    const encoder = e.codec || e.quality ? { encoder: encoderFor(codec, e.quality) } : {};
    const parts = await renderChunks({ name, chunks: planChunks(plan.segments, undefined, undefined, fps), canvas: plan.canvas, concurrency: env.EXPORT_CHUNK_CONCURRENCY, inputFor: (id) => (inputs.get(id) as PreparedInput).input, heightOf: (id) => inputs.get(id)?.probe.video?.height, ...encoder }, e, next(4));
    const ext = containerOf(codec);
    const out = path.join(e.workDir, `${name}.${ext}`);
    const withSound = kind === 'camera' ? soundPath : null;
    await joinVideo(parts, withSound, out, e, undefined, fps, codec);
    await assertVideo(out, plan.totalFrames, plan.canvas, Boolean(withSound), fps);
    files.push({ path: out, name: `${label}${kind === 'screen' ? ' screen' : ''}.${ext}`, contentType: mimeOf(codec), personId: p.id });
  }
  return files;
}

/**
 * One entry per person per source that plays in the edit. A person in an added source gets the
 * source's name in their file name ("Edit - Ana - Interview 2"), so two takes of one person stay apart;
 * each file is as long as the edit, silent and black where the other source plays, so they line up.
 */
function trackWork(e: JobEnv, playing: Set<string>): PersonWork[] {
  const used = new Map<string, number>();
  return e.sources.filter((src) => playing.has(src.key)).flatMap((src, i) => src.people.filter((p) => p.video || p.screen || soundTrackOf(p)).map((p) => {
    const base = i === 0 && src.at === 0 ? p.name : `${p.name} - ${(src.title || 'added file').replace(/\.[a-z0-9]{2,4}$/i, '')}`;
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    return { person: p, source: src.key, label: fileName(`${e.name} - ${base}${count > 1 ? ` ${count}` : ''}`), steps: (soundTrackOf(p) ? 1 : 0) + (p.video ? 4 : 0) + (p.screen ? 4 : 0) };
  }));
}

export async function tracksJob(e: JobEnv): Promise<JobResult> {
  const fps = e.fps ?? FPS;
  const cuts = frameCuts(e.doc, e.sources, fps);
  const totalFrames = cuts.reduce((sum, c) => sum + c.frames, 0);
  if (totalFrames === 0) throw new ExportError(NOTHING);
  const work = trackWork(e, new Set(cuts.map((c) => c.source)));
  if (work.length === 0) throw new ExportError(NOTHING);
  const wanted = work.flatMap(({ person: p }) => [
    ...(p.video ? [{ trackId: p.video.trackId, role: 'picture' as const }] : []),
    ...(p.screen ? [{ trackId: p.screen.trackId, role: 'screen' as const }] : []),
    ...(soundTrackOf(p) ? [{ trackId: soundTrackOf(p) as string, role: 'sound' as const }] : []),
  ]);
  const inputs = await prepareInputs(wanted, e.workDir, e.signal, span(e.report, 0, 0.05));
  const files: LocalFile[] = [];
  const all = work.reduce((sum, w) => sum + w.steps, 0);
  let before = 0;
  for (const w of work) {
    files.push(...await personFiles(e, w, cuts, inputs, span(e.report, 0.05 + 0.9 * (before / all), 0.05 + 0.9 * ((before + w.steps) / all))));
    before += w.steps;
  }
  // Separate tracks carry no mix and no loudness change by design. Sound clean-up, when the edit has it on, is applied to each
  // person's file (sliceVoices), like the preview: turning it off gives the sound exactly as recorded.
  return { files, durationSec: totalFrames / fps, skipped: [] };
}
