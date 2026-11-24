import fs from 'fs';
import path from 'path';
import { env } from '../../config/env';
import type { EditSource, SourcePerson } from '../editSource';
import type { EditDoc } from '../../utils/editSchema';
import { ExportError, prepareInputs, prepareSounds, type InputRole, type PreparedInput } from './inputs';
import { AUDIO_EXT, AUDIO_MIME, plannedSounds, quietRanges, sliceCuts, type AudioFormat } from './planAudio';
import { planChunks } from './planChunks';
import { allows4k, cutsOfSource, FPS, frameCuts, planSolo, planTimeline, SAMPLES_PER_FRAME, soundTrackOf, type AudioCut, type PlanSource, type Resolution, type Voice } from './planTimeline';
import { mixAudio, slicePerson, type Loudness } from './renderAudio';
import { audioJoins, framedTransitions, type AudioJoin } from './planTransitions';
import { voiceInput } from './cleanVoices';
import { clipCurve } from './planClipAudio';
import { applyCurve, detachedVoices } from './renderClipAudio';
import { BackgroundJob, docHasBackground } from './backgroundMasks';
import { assertVideo, joinVideo, renderChunks } from './renderVideo';
import { loadOverlayKit } from './overlayKit';
import { overlaySounds, prepareVideos, type VideoInput } from './overlayMedia';
import { overlayTracks, type OverlayTrack } from './planOverlays';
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
}
export interface LocalFile { path: string; name: string; contentType: string; personId?: string }
export interface JobResult { files: LocalFile[]; durationSec: number; skipped: string[]; loudness?: Loudness }

const span = (report: Report, from: number, to: number): Report => (f) => report(from + (to - from) * Math.min(1, Math.max(0, f)));
const fileName = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Export';
const NO_PICTURE = 'This take has no picture. Export it as audio instead.';
const NOT_4K = 'These recordings are not sharp enough for 4K. Choose 1080p.';
const NOTHING = 'This edit has nothing in it to export.';

/** Each voice's edited sound as a raw file in the work folder. A file already there (an export picked up again) is kept. */
async function sliceVoices(voices: Voice[], cuts: AudioCut[], totalSamples: number, inputs: Map<string, PreparedInput>, e: JobEnv, report: Report, joins: AudioJoin[]) {
  const out: Array<{ path: string; channels: number; gain: number; personId: string }> = [];
  // Clip volume and fades (planClipAudio.ts): one level curve every voice is multiplied by, when some clip has them.
  const curve = clipCurve(e.doc);
  for (const [i, v] of voices.entries()) {
    // Sound clean-up (cleanVoices.ts): the cleaned copy of this person's sound when the edit asks for it.
    const input = await voiceInput(v.trackId, inputs, e);
    const channels = Math.min(2, Math.max(1, input.probe.audio?.channels ?? 1));
    // A person can be in several sources: each source's sound of them is its own file, silent where another source plays.
    const file = path.join(e.workDir, `voice_${v.source}_${v.personId}.pcm`);
    if (!fs.existsSync(file)) {
      const raw = curve.length ? `${file}.cut` : file;
      if (!fs.existsSync(raw)) await slicePerson(input.input, channels, sliceCuts(cutsOfSource(cuts, v.source)), totalSamples, raw, e, span(report, i / voices.length, (i + 1) / voices.length), input.probe.audio?.leadSec ?? 0, joins);
      if (raw !== file) { await applyCurve(raw, file, channels, curve, e); fs.rmSync(raw, { force: true }); }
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
async function makeMix(e: JobEnv, plan: ReturnType<typeof planTimeline>, inputs: Map<string, PreparedInput>, format: AudioFormat, outPath: string, report: Report): Promise<Loudness | undefined> {
  const note = `${outPath}.json`;
  if (fs.existsSync(outPath) && fs.existsSync(note)) {
    report(1);
    return (JSON.parse(fs.readFileSync(note, 'utf8')) as { loudness?: Loudness }).loudness;
  }
  const totalSamples = plan.totalFrames * SAMPLES_PER_FRAME;
  // Detached clip sounds join as more voices of their people (renderClipAudio.ts).
  const voices = [...await sliceVoices(plan.voices, plan.cuts, totalSamples, inputs, e, span(report, 0, 0.5), plan.joins), ...await detachedVoices(plan.voices, totalSamples, inputs, e)];
  const added = await prepareSounds(plannedSounds(e.doc, plan.durationSec), e.workDir, e.signal);
  // Video overlays are heard too: each one's sound, placed on the edit, joins the mix after the added sounds.
  const media = await videoOverlays(e, plan.cuts);
  const sounds = [...added, ...(media ? await overlaySounds(media.tracks, media.videos, totalSamples, added.length, e) : [])];
  const part = path.join(e.workDir, `mixing.${AUDIO_EXT[format]}`);
  const loudness = await mixAudio({ voices, sounds, totalSamples, quiet: quietRanges(e.doc, plan.durationSec), loudness: e.doc.audio.loudness, format, outPath: part }, e, span(report, 0.5, 1));
  fs.renameSync(part, outPath);
  fs.writeFileSync(note, JSON.stringify({ loudness }));
  for (const v of voices) fs.rmSync(v.path, { force: true });
  return loudness;
}

/** The edit's video overlays that are on screen, with their files (no browser needed: sound only). */
async function videoOverlays(e: JobEnv, cuts: AudioCut[]): Promise<{ tracks: OverlayTrack[]; videos: Map<string, VideoInput> } | null> {
  if (!e.doc.overlays.some((o) => o.layer.type === 'video' && o.layer.visible)) return null;
  const kit = await loadOverlayKit(e.userId);
  const tracks = overlayTracks(e.doc, cuts, kit.scenes).filter((t) => t.overlay.layer.type === 'video');
  return { tracks, videos: (await prepareVideos(tracks, kit.logo, e)).videos };
}

const soundInputs = (voices: Voice[]): Array<{ trackId: string; role: InputRole }> => voices.map((v) => ({ trackId: v.trackId, role: 'sound' as const }));

export async function videoJob(e: JobEnv): Promise<JobResult> {
  if (e.resolution === '4k' && !allows4k(e.sources)) throw new ExportError(NOT_4K);
  const plan = planTimeline(e.doc, e.sources, e.resolution);
  if (plan.totalFrames === 0) throw new ExportError(NOTHING);
  const tiles = plan.segments.flatMap((s) => s.tiles).filter((t) => t.trackId);
  if (tiles.length === 0) throw new ExportError(NO_PICTURE);
  const wanted = [...tiles.map((t) => ({ trackId: t.trackId as string, role: (t.kind === 'screen' ? 'screen' : 'picture') as InputRole })), ...soundInputs(plan.voices)];
  const inputs = await prepareInputs(wanted, e.workDir, e.signal, span(e.report, 0, 0.04));
  const audioPath = path.join(e.workDir, 'mix.m4a');
  const loudness = await makeMix(e, plan, inputs, 'm4a', audioPath, span(e.report, 0.04, 0.14));
  const backgrounds = docHasBackground(e.doc) ? new BackgroundJob({ workDir: e.workDir, signal: e.signal, inputFor: (id) => (inputs.get(id) as PreparedInput).input }) : null;
  const layers = await prepareOverlayJob(e.doc, e.userId, e.sources.map((s) => ({ key: s.key, at: s.at })), plan.cuts, plan.canvas, e.workDir, e.signal);
  try {
    const parts = await renderChunks({
      name: 'v', chunks: planChunks(plan.segments), canvas: plan.canvas, concurrency: env.EXPORT_CHUNK_CONCURRENCY,
      inputFor: (id) => (inputs.get(id) as PreparedInput).input,
      ...(backgrounds ? { background: { prepare: (chunk) => backgrounds.prepare(chunk), drop: (files) => backgrounds.drop(files) } } : {}),
      ...(layers ? { overlay: { prepare: (chunk, onFrames) => overlayForChunk(layers, chunk, onFrames), drop: dropChunkOverlay } } : {}),
    }, e, span(e.report, 0.14, 0.92));
    await closeOverlayJob(layers);
    const out = path.join(e.workDir, 'export.mp4');
    await joinVideo(parts, audioPath, out, e, span(e.report, 0.92, 0.95));
    const checked = await assertVideo(out, plan.totalFrames, plan.canvas, true);
    const skipped = [...plan.skipped, ...readSkips(e.workDir)];
    return { files: [{ path: out, name: `${fileName(e.name)}.mp4`, contentType: 'video/mp4' }], durationSec: checked.durationSec, skipped, ...(loudness ? { loudness } : {}) };
  } finally {
    await closeOverlayJob(layers);
    await backgrounds?.close();
  }
}

export async function audioJob(e: JobEnv): Promise<JobResult> {
  const plan = planTimeline(e.doc, e.sources, '720p');
  if (plan.totalFrames === 0) throw new ExportError(NOTHING);
  const inputs = await prepareInputs(soundInputs(plan.voices), e.workDir, e.signal, span(e.report, 0, 0.1));
  const out = path.join(e.workDir, `export.${AUDIO_EXT[e.audioFormat]}`);
  const loudness = await makeMix(e, plan, inputs, e.audioFormat, out, span(e.report, 0.1, 0.95));
  // Overlays and captions are only ever seen; video overlays' sound is in the mix.
  const skipped = plan.skipped;
  return { files: [{ path: out, name: `${fileName(e.name)}.${AUDIO_EXT[e.audioFormat]}`, contentType: AUDIO_MIME[e.audioFormat] }], durationSec: plan.durationSec, skipped, ...(loudness ? { loudness } : {}) };
}

interface PersonWork { person: SourcePerson; source: string; label: string; steps: number }

/** One person's files: their camera with their sound (MP4), or their sound alone (WAV), and their shared screen (MP4). No mix, no loudness change, no layout. */
async function personFiles(e: JobEnv, w: PersonWork, cuts: AudioCut[], inputs: Map<string, PreparedInput>, report: Report): Promise<LocalFile[]> {
  const { person: p, label } = w;
  const files: LocalFile[] = [];
  const totalFrames = cuts.reduce((sum, c) => sum + c.frames, 0);
  const soundId = soundTrackOf(p);
  let step = 0;
  const next = (weight: number): Report => { const r = span(report, step / w.steps, (step + weight) / w.steps); step += weight; return r; };
  let soundPath: string | null = null;
  if (soundId) {
    const voice: Voice = { personId: p.id, name: p.name, trackId: soundId, gain: 1, source: w.source };
    const [sliced] = await sliceVoices([voice], cuts, totalFrames * SAMPLES_PER_FRAME, inputs, e, () => undefined, audioJoins(framedTransitions(e.doc, e.sources, cuts)));
    // Their part of any detached clip sound, where it was moved to: the track follows the edit's timing.
    const detached = await detachedVoices([voice], totalFrames * SAMPLES_PER_FRAME, inputs, e);
    const format: AudioFormat = p.video ? 'm4a' : 'wav';
    soundPath = path.join(e.workDir, `track_${w.source}_${p.id}.${AUDIO_EXT[format]}`);
    await mixAudio({ voices: [sliced, ...detached], sounds: [], totalSamples: totalFrames * SAMPLES_PER_FRAME, loudness: 'raw', format, outPath: soundPath }, e, next(1));
    for (const d of [sliced, ...detached]) fs.rmSync(d.path, { force: true });
    if (!p.video) files.push({ path: soundPath, name: `${label}.wav`, contentType: 'audio/wav', personId: p.id });
  }
  for (const [kind, media] of [['camera', p.video], ['screen', p.screen]] as const) {
    if (!media) continue;
    const plan = planSolo(e.doc, media.trackId, inputs.get(media.trackId)?.probe.video ?? {}, p.id, e.sources, w.source);
    const name = `t_${w.source}_${p.id}_${kind}`;
    const parts = await renderChunks({ name, chunks: planChunks(plan.segments), canvas: plan.canvas, concurrency: env.EXPORT_CHUNK_CONCURRENCY, inputFor: (id) => (inputs.get(id) as PreparedInput).input }, e, next(4));
    const out = path.join(e.workDir, `${name}.mp4`);
    const withSound = kind === 'camera' ? soundPath : null;
    await joinVideo(parts, withSound, out, e);
    await assertVideo(out, plan.totalFrames, plan.canvas, Boolean(withSound));
    files.push({ path: out, name: `${label}${kind === 'screen' ? ' screen' : ''}.mp4`, contentType: 'video/mp4', personId: p.id });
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
  const cuts = frameCuts(e.doc, e.sources);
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
  return { files, durationSec: totalFrames / FPS, skipped: [] };
}
