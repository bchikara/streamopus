import fs from 'fs';
import path from 'path';
import { makeCleanCopy } from '../cleanSound/make';
import { runFfmpeg } from '../export/ffmpegRun';
import { inputOptions } from '../export/planChunks';
import { parseEbur128 } from '../export/planAudio';
import type { Enhancer } from '../aiProviders/types';
import {
  TARGETS, TRUE_PEAK, VOICE_STRENGTH, correction, gainToTarget, levelGraph, masterGraph, measureMix, measureVoice, mixGraph, totalSamplesOf,
  type EnhanceTarget, type Loudness, type Measured, type SpeakerLevel,
} from './plan';

/**
 * Makes one enhanced rendition of a take on local files or storage links
 * (plan.ts says what and why). No database and no storage writes, so the
 * check can run it on generated voices: store.ts downloads nothing, it hands
 * signed links in and uploads what comes out.
 */

export interface VoiceIn {
  trackId: string;
  name: string;
  /** Local path or storage link of the person's sound as recorded. */
  input: string;
  /** How long after the start of the file its sound starts (ffmpegRun.ts probeMedia). */
  leadSec: number;
  durationSec: number;
  /** A Studio sound copy the editor already made at VOICE_STRENGTH (lined up with the take), reused instead of made again. */
  cleaned?: string;
}

export interface RenderInput {
  voices: VoiceIn[];
  durationSec: number;
  target: EnhanceTarget;
  outDir: string;
  enhancer: Enhancer;
  signal: AbortSignal;
  workDir?: string;
  onProgress?: (fraction: number) => void;
}

export interface Rendered { master: string; after: string; before: string; measured: Measured; gainDb: number }

const BASE = ['-hide_banner', '-nostdin', '-nostats', '-y'];
const FLAC_OUT = ['-c:a', 'flac', '-sample_fmt', 's16', '-ar', '48000', '-ac', '1'];
const AAC_OUT = ['-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '1', '-movflags', '+faststart'];

interface Ctx { r: RenderInput; seconds: number; step: (from: number, to: number) => (sec: number) => void }

const inputsOf = (files: string[]): string[] => files.flatMap((f) => [...inputOptions(f), '-i', f]);

async function measure(c: Ctx, files: string[], graph: string, from: number, to: number): Promise<Loudness> {
  const done = await runFfmpeg([...BASE, '-loglevel', 'info', '-progress', 'pipe:1', ...inputsOf(files), '-filter_complex', graph, '-map', '[out]', '-f', 'null', '-'],
    { signal: c.r.signal, ...(c.r.workDir ? { workDir: c.r.workDir } : {}), onTime: c.step(from, to) });
  const m = parseEbur128(done.stderr);
  return m ? { lufs: m.integrated, truePeak: m.truePeak } : { lufs: -120, truePeak: -120 };
}

async function write(c: Ctx, files: string[], graph: string, out: string[], from: number, to: number): Promise<void> {
  await runFfmpeg([...BASE, '-loglevel', 'error', '-progress', 'pipe:1', ...inputsOf(files), '-filter_complex', graph, '-map', '[out]', ...out],
    { signal: c.r.signal, ...(c.r.workDir ? { workDir: c.r.workDir } : {}), onTime: c.step(from, to) });
}

/** Each voice's loudness as recorded (the speaker spread before). */
async function voiceLevels(c: Ctx, files: Array<{ v: VoiceIn; file: string; lead: number }>, from: number, to: number): Promise<SpeakerLevel[]> {
  const out: SpeakerLevel[] = [];
  const span = (to - from) / Math.max(1, files.length);
  for (const [i, f] of files.entries()) {
    const m = await measure(c, [f.file], measureVoice(f.lead), from + span * i, from + span * (i + 1));
    out.push({ trackId: f.v.trackId, name: f.v.name, lufs: m.lufs });
  }
  return out;
}

/** The original voices mixed at the target: the "before" side of the comparison. */
async function makeBefore(c: Ctx, total: number): Promise<{ file: string; mix: Loudness }> {
  const { voices, outDir } = c.r;
  const files = voices.map((v) => v.input);
  const leads = voices.map((v) => v.leadSec);
  const mix = await measure(c, files, measureMix(leads), 0.1, 0.15);
  const file = path.join(outDir, 'before.m4a');
  await write(c, files, masterGraph(leads, gainToTarget(mix.lufs, TARGETS[c.r.target].lufs), total), [...AAC_OUT, file], 0.15, 0.2);
  return { file, mix };
}

/** Local engine: every voice through Studio sound (level-matched at VOICE_LUFS), then mixed at the target. */
async function localMaster(c: Ctx, total: number): Promise<{ master: string; speakers: SpeakerLevel[]; gainDb: number }> {
  const { voices, outDir, signal } = c.r;
  const span = 0.55 / voices.length;
  const cleaned: string[] = [];
  for (const [i, v] of voices.entries()) {
    if (v.cleaned) { cleaned.push(v.cleaned); continue; }
    const dir = path.join(outDir, `voice-${i}`);
    await fs.promises.mkdir(dir, { recursive: true });
    const made = await makeCleanCopy({
      input: v.input, leadSec: v.leadSec, durationSec: v.durationSec, strength: VOICE_STRENGTH, outDir: dir, preview: false, signal,
      ...(c.r.workDir ? { workDir: c.r.workDir } : {}), onProgress: (f) => c.r.onProgress?.(0.2 + span * (i + f)),
    });
    cleaned.push(made.flac);
  }
  const speakers = await voiceLevels(c, voices.map((v, i) => ({ v, file: cleaned[i], lead: 0 })), 0.75, 0.8);
  const leads = cleaned.map(() => 0);
  const mix = await measure(c, cleaned, measureMix(leads), 0.8, 0.85);
  const gainDb = gainToTarget(mix.lufs, TARGETS[c.r.target].lufs);
  const master = path.join(outDir, 'master.flac');
  await write(c, cleaned, masterGraph(leads, gainDb, total), [...FLAC_OUT, master], 0.85, 0.9);
  return { master, speakers, gainDb };
}

/** Hosted engine: the original mix as one FLAC, sent to the provider, its answer kept as the master. */
async function hostedMaster(c: Ctx, total: number): Promise<{ master: string; speakers: SpeakerLevel[]; gainDb: number }> {
  const { voices, outDir, enhancer, signal } = c.r;
  if (!enhancer.hosted) throw new Error('not a hosted enhancer');
  const raw = path.join(outDir, 'original-mix.flac');
  await write(c, voices.map((v) => v.input), `${mixGraph(voices.map((v) => v.leadSec))};[mix]apad=whole_len=${total},atrim=end_sample=${total}[out]`, [...FLAC_OUT, raw], 0.2, 0.3);
  const master = path.join(outDir, 'hosted.flac');
  await enhancer.enhanceFile({ file: raw, targetLufs: TARGETS[c.r.target].lufs, truePeakDb: TRUE_PEAK, outPath: master, signal, onProgress: (f) => c.r.onProgress?.(0.3 + 0.6 * f) });
  return { master, speakers: [], gainDb: 0 };
}

/** The master measured; off target by more than the tolerance, it gets one more gain step. */
async function settle(c: Ctx, master: string, total: number): Promise<{ file: string; loud: Loudness }> {
  const target = TARGETS[c.r.target].lufs;
  const loud = await measure(c, [master], measureVoice(0), 0.9, 0.93);
  const extra = correction(loud.lufs, target);
  if (extra === 0) return { file: master, loud };
  const fixed = path.join(c.r.outDir, 'master-fixed.flac');
  await write(c, [master], levelGraph(extra, total), [...FLAC_OUT, fixed], 0.93, 0.95);
  return { file: fixed, loud: await measure(c, [fixed], measureVoice(0), 0.95, 0.96) };
}

export async function renderEnhance(r: RenderInput): Promise<Rendered> {
  if (r.voices.length === 0) throw new Error('no voices to enhance');
  const seconds = Math.max(1, r.durationSec);
  const c: Ctx = { r, seconds, step: (from, to) => (sec) => r.onProgress?.(from + (to - from) * Math.min(1, sec / seconds)) };
  const total = totalSamplesOf(r.durationSec);
  const beforeSpeakers = await voiceLevels(c, r.voices.map((v) => ({ v, file: v.input, lead: v.leadSec })), 0, 0.1);
  const before = await makeBefore(c, total);
  const made = r.enhancer.hosted ? await hostedMaster(c, total) : await localMaster(c, total);
  const settled = await settle(c, made.master, total);
  const after = path.join(r.outDir, 'after.m4a');
  await write(c, [settled.file], `${mixGraph([0])};[mix]anull[out]`, [...AAC_OUT, after], 0.96, 1);
  r.onProgress?.(1);
  return {
    master: settled.file, after, before: before.file, gainDb: made.gainDb,
    measured: { before: { ...before.mix, speakers: beforeSpeakers }, after: { ...settled.loud, speakers: made.speakers } },
  };
}
