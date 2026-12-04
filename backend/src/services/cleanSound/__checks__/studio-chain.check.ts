// Studio sound (../studio.ts, ../make.ts, ../chain.ts): the filter-chain builder, the strength mapping, and real renders.
//
//   run (from backend/):  npx tsx src/services/cleanSound/__checks__/studio-chain.check.ts
//   needs: ffmpeg with arnndn
//
// A voice-like sound (130 Hz voice with harmonics, vibrato, syllables; 1.5 s on, 1 s off) over pink
// noise, hiss and a short room echo is made into Studio sound copies. Each copy must be lined up with
// the original, keep its length, have the noise between "sentences" lower against the voice (more at
// a higher strength), and land on the voice loudness target (or the peak ceiling). The same graph with
// the processed share set to 0 must give back the original sample for sample, and an edit at
// strength 0 must export the file as recorded (no copy). RNNoise must give the same sound in every
// ffmpeg process (ffmpeg's arnndn before the 2026 fixes did not, see ../make.ts).

import { execFile, execFileSync, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { CLEAN_ENGINE, HIGHPASS_HZ, MODEL_PATH, STUDIO_DEFAULT, decodeFilter, filterPath, STUDIO_ENGINE, cleanKeys, cleanStrengthFor, cleanStrengthOf, engineOf, isCurrent, isStrength, strengthKey, VOICE_LUFS, VOICE_PEAK } from '../chain';
import { makeCleanCopy } from '../make';
import { STUDIO_DELAY, preGain, studioCompressor, studioEq, studioGraph, studioWet } from '../studio';
import { voiceInput } from '../../export/cleanVoices';
import type { PreparedInput } from '../../export/inputs';
import type { EditDoc } from '../../../utils/editSchema';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

// Strength mapping.
check(studioWet(0) === 0 && studioWet(100) === 1 && studioWet(60) === 0.84 && studioWet(30) === 0.51, 'processed share: 0 none, 30 about half, 60 84%, 100 all', [0, 30, 60, 100].map(studioWet));
check([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].every((a, i, all) => i === 0 || studioWet(a) > studioWet(all[i - 1])), 'the processed share rises with every step of the dial');
check(STUDIO_DEFAULT === 60, 'default strength is 60 (subtle)');
check(strengthKey(60, 'studio') === 's60' && strengthKey(40, 'studio') === 's40' && strengthKey(40) === 'light', 'studio strengths are s<amount>; noise removal keeps its names');
check(isStrength('s60') && isStrength('s10') && isStrength('s100') && !isStrength('s0') && !isStrength('s65') && !isStrength('s') && isStrength('strong'), 'which studio strengths are accepted');
check(engineOf('s60') === STUDIO_ENGINE && engineOf('strong') === CLEAN_ENGINE && engineOf('light') === CLEAN_ENGINE && engineOf('a60') === CLEAN_ENGINE, 'each strength has its engine (strong is noise removal)');
check(cleanKeys('t1', 's60').key === `uploads/clean-sound/t1/s60-${STUDIO_ENGINE}.flac` && cleanKeys('t1', 's60').previewKey.endsWith(`s60-${STUDIO_ENGINE}.m4a`), 'stored by strength and engine (the settings key)');
const row = { status: 'ready', engine: STUDIO_ENGINE, sourceKey: 'k', key: 'x' };
check(isCurrent(row, 'k') && !isCurrent({ ...row, engine: 'studio-0' }, 'k'), 'a studio copy from an older engine is made again');
check(cleanStrengthOf({ enhanceMode: 'studio' }) === 's60' && cleanStrengthOf({ enhanceMode: 'studio', enhanceAmount: 30 }) === 's30' && cleanStrengthOf({}) === 'light', 'the edit asks for studio at 60 unless it says otherwise; noise removal unchanged');
check(cleanStrengthOf({ enhanceMode: 'studio', enhanceAmount: 0 }) === null && cleanStrengthOf({ enhanceAmount: 0 }) === null, 'strength 0 asks for no copy');
const people = { audio: { enhanceMode: 'studio', enhanceAmount: 70 }, people: { ada: { voice: { clean: 0 } }, bo: { voice: { clean: 40 } } } };
check(cleanStrengthFor(people, 'ada') === null && cleanStrengthFor(people, 'bo') === 's40' && cleanStrengthFor(people, 'cy') === 's70', 'a person\'s own strength wins, 0 leaves them as recorded');
check(preGain(-30) === 10 && preGain(-12) === -8 && preGain(-70) === 0 && preGain(-45) === 15, 'pre-gain towards the voice target, within the limits');

// The filter-chain builder.
const g = studioGraph(0, 's60', { pre: 4, level: -1.5 });
const order = ['volume=4.00dB', 'asplit=2[sdry][swet]', `adelay=${STUDIO_DELAY}S`, 'highpass=f=80', 'arnndn=m=', 'afftdn=nr=10', 'sidechaingate=', 'sidechaincompress=', studioEq(), studioCompressor(), "weights='0.16 0.84'", `atrim=start_sample=${STUDIO_DELAY}`, `apad=pad_len=${STUDIO_DELAY}`, 'volume=-1.50dB[clean]'];
const at = order.map((p) => g.indexOf(p));
check(at.every((i) => i >= 0), 'every step is in the graph', order.filter((_, i) => at[i] < 0));
check(at.slice(3).every((i, k, all) => k === 0 || i > all[k - 1]), 'in order: high-pass, RNNoise, afftdn, echo, de-ess, EQ, compressor, blend, trim, level');
check((g.match(/biquad=/g) ?? []).length === 3 + 3 && (studioEq().match(/biquad=/g) ?? []).length === 3, 'three EQ bands, plus the de-esser band split and the two level followers', (g.match(/biquad=/g) ?? []).length);
check(STUDIO_DELAY === 1680, 'the original waits as long as RNNoise and afftdn delay the processed voice');
check(!studioGraph(0, 's60').includes('volume='), 'no gain steps when the gains are 0');

// Real renders.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-check-'));
const RATE = 48000;
const VOICE = '(sin(2*PI*130*t+3*sin(2*PI*5*t))+0.6*sin(2*PI*260*t)+0.4*sin(2*PI*390*t)+0.3*sin(2*PI*520*t)+0.2*sin(2*PI*780*t)+0.1*sin(2*PI*1040*t)+0.05*sin(2*PI*3100*t))*0.05*(0.55+0.45*sin(2*PI*4*t))*lt(mod(t,2.5),1.5)';

function makeInput(file: string): void {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${VOICE}':s=${RATE}:d=12.5`,
    '-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=0.008:seed=3:r=${RATE}:d=12.5`, '-f', 'lavfi', '-i', `anoisesrc=color=white:amplitude=0.002:seed=9:r=${RATE}:d=12.5`,
    '-filter_complex', '[0]aecho=0.8:0.5:60|110:0.3|0.15[v];[v][1][2]amix=inputs=3:normalize=0', '-ac', '1', '-c:a', 'pcm_f32le', file]);
}
function samples(file: string, filter?: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, ...(filter ? ['-af', filter] : []), '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 64 * 1024 * 1024 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}
const db = (x: Float32Array, a: number, b: number) => { let s = 0; const from = Math.round(a * RATE); const to = Math.round(b * RATE); for (let i = from; i < to; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (to - from) + 1e-20); };
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const voiceDb = (x: Float32Array) => mean([0, 1, 2, 3].map((k) => db(x, k * 2.5 + 0.2, k * 2.5 + 1.3)));
const gapDb = (x: Float32Array) => mean([0, 1, 2, 3].map((k) => db(x, k * 2.5 + 1.9, k * 2.5 + 2.4)));
function lag(x: Float32Array, y: Float32Array): number {
  let best = 0; let bestV = -Infinity;
  const from = Math.round(0.3 * RATE); const n = Math.round(1.0 * RATE);
  for (let d = -2000; d <= 2000; d++) { let s = 0; for (let i = from; i < from + n; i += 2) s += x[i] * y[i + d]; if (s > bestV) { bestV = s; best = d; } }
  return best;
}
const lufsOf = (file: string) => {
  const err = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const sum = err.slice(err.lastIndexOf('Summary:'));
  return { lufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(sum)?.[1]), peak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(sum)?.[1]) };
};

/** The same graph with the processed share forced to 0: must be the original, sample for sample. */
function dryEqualsOriginal(input: string, x: Float32Array): void {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', input, '-filter_complex', studioGraph(0, 's60', { pre: 0, level: 0 }, { wet: 0 }), '-map', '[clean]', '-f', 'f32le', '-'], { maxBuffer: 64 * 1024 * 1024 });
  const y = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  let worst = 0;
  for (let i = 0; i < x.length; i++) worst = Math.max(worst, Math.abs(x[i] - y[i]));
  check(y.length >= x.length && worst < 1e-6, 'processed share 0: the original comes out untouched and lined up', { worst, in: x.length, out: y.length });
}

/** An edit at strength 0 exports the file as recorded: the export's voice input is the original itself. */
async function zeroExportsOriginal(input: string): Promise<void> {
  const raw: PreparedInput = { trackId: 't', input, local: true, sizeBytes: 1, probe: { durationSec: 12.5 } } as PreparedInput;
  const doc = { audio: { loudness: '-16', enhance: true, enhanceMode: 'studio', enhanceAmount: 0 }, people: {} } as unknown as EditDoc;
  const got = await voiceInput('t', 'p', new Map([['t', raw]]), { doc, workDir: dir, signal: new AbortController().signal });
  check(got === raw, 'strength 0: the export reads the file as recorded');
}

/**
 * ffmpeg's arnndn before the 2026-07/10 fixes read floats past its arrays, so
 * one process could clean differently from another (Ubuntu 24.04's ffmpeg:
 * one of two results per process). Eight processes at once must agree.
 */
async function sameInEveryProcess(input: string): Promise<void> {
  const graph = `[0:a:0]${decodeFilter(0)},highpass=f=${HIGHPASS_HZ},arnndn=m=${filterPath(MODEL_PATH)}[o]`;
  const once = () => new Promise<string>((resolve, reject) => {
    execFile('ffmpeg', ['-v', 'error', '-i', input, '-filter_complex', graph, '-map', '[o]', '-f', 'f32le', '-'], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
      (err, out) => (err ? reject(err) : resolve(createHash('sha256').update(out).digest('hex'))));
  });
  const results = new Set(await Promise.all(Array.from({ length: 8 }, once)));
  const version = execFileSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8' }).split('\n')[0];
  check(results.size === 1, 'RNNoise gives the same sound in every ffmpeg process (needs an ffmpeg with the arnndn fixes of 2026, make.ts)', { results: results.size, of: 8, version });
}

/** The float WAV between make.ts's passes is gone after a copy, and after a copy stopped while it is being written. */
async function noFloatWavLeft(input: string): Promise<void> {
  const leftovers = (d: string) => fs.readdirSync(d).filter((f) => f.endsWith('.raw.wav'));
  check(['s30', 's60', 's100'].every((s) => leftovers(path.join(dir, s)).length === 0), 'no float WAV is left beside a finished copy');
  const out = fs.mkdtempSync(path.join(dir, 'stopped-'));
  const control = new AbortController();
  const raw = path.join(out, 'clean-s60.raw.wav');
  const watch = setInterval(() => { if (fs.existsSync(raw)) control.abort(); }, 5);
  const ended = await makeCleanCopy({ input, leadSec: 0, durationSec: 12.5, strength: 's60', outDir: out, preview: false, signal: control.signal })
    .then(() => 'finished', (e: unknown) => (e as Error).name || 'failed');
  clearInterval(watch);
  check(control.signal.aborted && ended !== 'finished' && leftovers(out).length === 0, 'stopped while the float WAV is written: it is removed', { aborted: control.signal.aborted, ended, left: leftovers(out) });
}

async function studioCopy(input: string, amount: number): Promise<{ y: Float32Array; flac: string; m4a?: string; measured: number; gainDb: number }> {
  const out = path.join(dir, `s${amount}`);
  fs.mkdirSync(out);
  const made = await makeCleanCopy({ input, leadSec: 0, durationSec: 12.5, strength: strengthKey(amount, 'studio'), outDir: out, preview: amount === 60, signal: new AbortController().signal });
  return { y: samples(made.flac), flac: made.flac, ...(made.m4a ? { m4a: made.m4a } : {}), measured: made.lufs, gainDb: made.gainDb };
}

async function run(): Promise<void> {
  const input = path.join(dir, 'in.wav');
  makeInput(input);
  const x = samples(input);
  const hx = samples(input, 'highpass=f=80');
  const before = voiceDb(x) - gapDb(x);
  dryEqualsOriginal(input, x);
  await sameInEveryProcess(input);
  await zeroExportsOriginal(input);
  const gained: Record<number, number> = {};
  for (const amount of [30, 60, 100]) {
    const c = await studioCopy(input, amount);
    const d = lag(hx, c.y);
    // A blend of the original with its high-passed, EQ'd self can move the correlation peak by a few samples (phase, not delay).
    check(Math.abs(d) <= 5, `s${amount}: lined up with the original`, d);
    check(c.y.length >= x.length, `s${amount}: as long as the original`, { in: x.length, out: c.y.length });
    gained[amount] = (voiceDb(c.y) - gapDb(c.y)) - before;
    const { lufs, peak } = lufsOf(c.flac);
    check(Math.abs(lufs - VOICE_LUFS) <= 1 || (lufs < VOICE_LUFS && peak >= VOICE_PEAK - 0.3), `s${amount}: lands on the voice loudness target (${VOICE_LUFS} LUFS), or is held by the peak ceiling`, { lufs, peak });
    check(peak <= VOICE_PEAK + 0.3, `s${amount}: under the peak ceiling`, peak);
    process.stdout.write(`  s${amount}: noise between sentences ${gained[amount].toFixed(1)} dB lower against the voice, ${lufs} LUFS (measured ${c.measured} LUFS before the level, total gain ${c.gainDb} dB)\n`);
    if (c.m4a) check(Math.abs(lag(c.y, samples(c.m4a))) <= 3, `s${amount}: the preview copy is lined up with the export copy`);
  }
  check(gained[30] >= 2.5, 's30: the noise floor drops', gained[30]);
  check(gained[60] >= 10, 's60 (default): the noise floor drops clearly', gained[60]);
  check(gained[100] > gained[60] && gained[60] > gained[30], 'more strength, lower noise', gained);
  // Made again in other ffmpeg processes, the copy is the same file.
  const again = await makeCleanCopy({ input, leadSec: 0, durationSec: 12.5, strength: 's100', outDir: fs.mkdtempSync(path.join(dir, 'again-')), preview: false, signal: new AbortController().signal });
  const first = path.join(dir, 's100', 'clean-s100.flac');
  await noFloatWavLeft(input);
  const same = fs.readFileSync(first).equals(fs.readFileSync(again.flac));
  check(same, 's100 made twice from the same file comes out the same', { first: lufsOf(first), again: lufsOf(again.flac), measured: [again.lufs, again.gainDb] });
}

run()
  .catch((e: unknown) => { fail++; process.stdout.write(`  FAIL threw: ${(e as Error).message}\n`); })
  .finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    void mongoose.disconnect();
    process.stdout.write(`studio-chain: ${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  });
