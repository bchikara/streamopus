import fs from 'fs';
import path from 'path';
import { duckOptions } from '../../utils/mix';
import { forKind, planBookends, VIDEO_DIP_SEC, type BookendFile, type BookendPlan, type ResolvedBookends } from '../../utils/bookendRules';
import { CancelledError, probeMedia, runFfmpeg } from './ffmpegRun';
import { ExportError } from './inputs';
import { levelMix, type AudioContext, type Loudness, type MixInput } from './renderAudio';
import type { AudioFormat } from './planAudio';
import { SAMPLE_RATE } from './planTimeline';
import { audioCodecArgs, containerArgs, containerOf, pixFmtOf, videoCodecArgs, type Codec, type Encoder } from './codecs';
import { downloadTo } from './storage';

/**
 * Adds a show's intro and outro (utils/bookendRules.ts) to a finished file: an export's mix or
 * video, or a podcast episode's sound. The episode, the intro and the outro are mixed as one
 * programme and levelled to the same loudness target again (renderAudio.ts levelMix), so a -16 LUFS
 * podcast stays -16 LUFS with music added at either end. Ducking: the episode's own sound keys a
 * compressor on the intro's tail and the outro's head (utils/mix.ts duckOptions, the editor's ducker).
 */

const BOOKEND_FAILED = 'The show\'s intro or outro could not be read. Pick it again in the show\'s settings.';
const STEREO = 'aformat=sample_fmts=fltp:channel_layouts=stereo';
const n3 = (n: number) => n.toFixed(3);
const samples = (sec: number) => Math.round(sec * SAMPLE_RATE);
const fit = (total: number) => `apad=whole_len=${total},atrim=end_sample=${total}`;

export interface BookendInputs { intro?: { path: string; sec: number; file: BookendFile }; outro?: { path: string; sec: number; file: BookendFile } }

/** Copies the intro and outro from storage into `dir` and reads their length. Only Cue's own asset addresses are read. */
export async function fetchBookends(b: ResolvedBookends, dir: string, signal: AbortSignal): Promise<BookendInputs> {
  const one = async (f: BookendFile | undefined, name: string) => {
    if (!f) return undefined;
    const m = /^\/api\/setups\/assets\/([\w.-]+)$/.exec(f.src);
    if (!m) throw new ExportError(BOOKEND_FAILED, `Bookend src not allowed: ${f.src.slice(0, 60)}`);
    const local = path.join(dir, `${name}${path.extname(m[1]).toLowerCase() || '.bin'}`);
    try {
      if (!fs.existsSync(local)) await downloadTo(`uploads/setup-assets/${m[1]}`, local, signal);
      const probe = await probeMedia(local);
      if (!probe.audio) throw new Error('no sound');
      return { path: local, sec: probe.audio.durationSec || probe.durationSec, file: f };
    } catch (error) {
      if (signal.aborted) throw new CancelledError();
      throw new ExportError(BOOKEND_FAILED, `${name}: ${(error as Error).message}`);
    }
  };
  const intro = await one(b.intro, 'bookend_intro');
  const outro = await one(b.outro, 'bookend_outro');
  return { ...(intro ? { intro } : {}), ...(outro ? { outro } : {}) };
}

/**
 * The sound graph: input 0 is the episode, then the intro, then the outro (only those there are).
 * Everything is placed on one clock and padded to `totalSamples`, so each compressor sees its key
 * from the same moment, and the sum ends in `[mix]`.
 */
export function bookendGraph(plan: BookendPlan, has: { intro: boolean; outro: boolean }, introSec: number, duckDb: number, totalSamples: number): string {
  const f: string[] = [];
  const keys = (has.intro ? 1 : 0) + (has.outro ? 1 : 0);
  const main = `[0:a:0]aresample=${SAMPLE_RATE},${STEREO}${plan.mainAt > 0 ? `,adelay=${samples(plan.mainAt)}S:all=1` : ''},${fit(totalSamples)}`;
  f.push(keys ? `${main},asplit=${keys + 1}[m]${has.intro ? '[k1]' : ''}${has.outro ? '[k2]' : ''}` : `${main}[m]`);
  const parts = ['m'];
  let input = 1;
  if (has.intro) {
    const fade = plan.introFade > 0 ? `,afade=t=out:st=${n3(Math.max(0, introSec - plan.introFade))}:d=${n3(plan.introFade)}` : '';
    f.push(`[${input}:a:0]aresample=${SAMPLE_RATE},${STEREO},atrim=end=${n3(introSec)}${fade},${fit(totalSamples)}[ir]`);
    f.push(`[ir][k1]sidechaincompress=${duckOptions(duckDb)}[i]`);
    parts.push('i');
    input++;
  }
  if (has.outro && plan.outroAt !== null) {
    const fade = plan.outroFade > 0 ? `,afade=t=in:st=0:d=${n3(plan.outroFade)}` : '';
    f.push(`[${input}:a:0]aresample=${SAMPLE_RATE},${STEREO}${fade},adelay=${samples(plan.outroAt)}S:all=1,${fit(totalSamples)}[or]`);
    f.push(`[or][k2]sidechaincompress=${duckOptions(duckDb)}[o]`);
    parts.push('o');
  }
  f.push(`${parts.map((p) => `[${p}]`).join('')}amix=inputs=${parts.length}:normalize=0:dropout_transition=0,${fit(totalSamples)},asetnsamples=n=1024:p=0[mix]`);
  return f.join(';');
}

export interface BookendAudio {
  mainPath: string; mainSec: number; inputs: BookendInputs; b: ResolvedBookends;
  /** Audio files overlap the joins; video files sit end to end (the picture cannot overlap). */
  overlap: boolean;
  /** For video: the intro and outro lengths in whole frames, so sound and picture end together. */
  introSec?: number; outroSec?: number;
  loudness: MixInput['loudness']; format: AudioFormat; outPath: string;
}

/** Mixes the episode with its intro and outro and levels the result. */
export async function bookendAudio(a: BookendAudio, ctx: AudioContext, onProgress?: (f: number) => void): Promise<{ plan: BookendPlan; loudness?: Loudness }> {
  const introSec = a.introSec ?? a.inputs.intro?.sec ?? 0;
  const outroSec = a.outroSec ?? a.inputs.outro?.sec ?? 0;
  const plan = planBookends(introSec, a.mainSec, outroSec, a.b.crossfadeSec, a.overlap);
  const totalSamples = samples(plan.totalSec);
  const has = { intro: Boolean(a.inputs.intro), outro: Boolean(a.inputs.outro) };
  const graph = bookendGraph(plan, has, introSec, a.b.duckDb, totalSamples);
  const args = ['-i', a.mainPath, ...(a.inputs.intro ? ['-i', a.inputs.intro.path] : []), ...(a.inputs.outro ? ['-i', a.inputs.outro.path] : [])];
  const loudness = await levelMix({ args, graph, totalSamples, loudness: a.loudness, format: a.format, outPath: a.outPath }, ctx, onProgress);
  return { plan, ...(loudness ? { loudness } : {}) };
}

/** Bookends a file of this kind takes, or null. A sound-only intro never goes on a video. */
export const bookendsFor = (b: ResolvedBookends | null | undefined, picture: boolean) => forKind(b, picture);

export interface BookendVideo {
  mainPath: string; mainFrames: number; fps: number; canvas: { w: number; h: number };
  inputs: BookendInputs; b: ResolvedBookends; codec: Codec; encoder: Encoder;
  loudness: MixInput['loudness']; workDir: string; outPath: string;
}

/** The picture chain of an intro or outro: fitted into the canvas on black, at the export's rate, cut to whole frames, dipping to black at the join. */
function pictureChain(input: number, frames: number, v: BookendVideo, dip: 'in' | 'out', label: string): string {
  const { w, h } = v.canvas;
  const sec = frames / v.fps;
  const d = Math.min(VIDEO_DIP_SEC, sec / 2);
  const fade = dip === 'out' ? `fade=t=out:st=${n3(sec - d)}:d=${n3(d)}` : `fade=t=in:st=0:d=${n3(d)}`;
  return `[${input}:v:0]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${v.fps},trim=end_frame=${frames},setpts=PTS-STARTPTS,format=${pixFmtOf(v.codec, v.encoder.quality)},${fade}[${label}]`;
}

/**
 * A video with its intro and outro: the sound first (bookendAudio, end to end, levelled), then the
 * picture joined (intro, episode, outro) and encoded once with the export's own codec settings.
 * Returns the frame count, checked against the file.
 */
export async function bookendVideo(v: BookendVideo, ctx: AudioContext, onProgress?: (f: number) => void): Promise<{ frames: number; plan: BookendPlan; loudness?: Loudness }> {
  const frames = (s?: { sec: number }) => (s ? Math.max(1, Math.round(s.sec * v.fps)) : 0);
  const nIntro = frames(v.inputs.intro);
  const nOutro = frames(v.inputs.outro);
  const audioPath = path.join(v.workDir, 'bookend_mix.m4a');
  const sound = await bookendAudio({
    mainPath: v.mainPath, mainSec: v.mainFrames / v.fps, inputs: v.inputs, b: v.b, overlap: false, introSec: nIntro / v.fps, outroSec: nOutro / v.fps,
    loudness: v.loudness, format: 'm4a', outPath: audioPath,
  }, ctx, (f) => onProgress?.(f * 0.3));
  const chains: string[] = [];
  const labels: string[] = [];
  let input = 1;
  if (v.inputs.intro) { chains.push(pictureChain(input++, nIntro, v, 'out', 'vi')); labels.push('vi'); }
  chains.push(`[0:v:0]setsar=1,format=${pixFmtOf(v.codec, v.encoder.quality)},setpts=PTS-STARTPTS[vm]`);
  labels.push('vm');
  if (v.inputs.outro) { chains.push(pictureChain(input++, nOutro, v, 'in', 'vo')); labels.push('vo'); }
  chains.push(`${labels.map((l) => `[${l}]`).join('')}concat=n=${labels.length}:v=1:a=0[v]`);
  const total = nIntro + v.mainFrames + nOutro;
  await runFfmpeg([
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y',
    '-i', v.mainPath, ...(v.inputs.intro ? ['-i', v.inputs.intro.path] : []), ...(v.inputs.outro ? ['-i', v.inputs.outro.path] : []), '-i', audioPath,
    '-filter_complex', chains.join(';'), '-map', '[v]', '-map', `${input}:a:0`, ...videoCodecArgs(v.encoder, v.fps), ...audioCodecArgs(v.codec),
    '-frames:v', String(total), ...containerArgs(containerOf(v.codec), true), v.outPath,
  ], { ...ctx, onTime: (sec) => onProgress?.(0.3 + 0.7 * Math.min(1, sec / (total / v.fps))) });
  fs.rmSync(audioPath, { force: true });
  const probe = await probeMedia(v.outPath, true);
  if (!probe.video || probe.video.frames !== total) throw new Error(`The export with its intro holds ${probe.video?.frames ?? 0} frames, planned ${total}`);
  return { frames: total, plan: sound.plan, ...(sound.loudness ? { loudness: sound.loudness } : {}) };
}
