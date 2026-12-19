// Sound clean-up (../chain.ts, ../make.ts): the filter, the level rule, and the real processing.
//
//   run (from backend/):  npx tsx src/services/cleanSound/__checks__/clean-chain.check.ts
//   needs: ffmpeg with arnndn
//
// A voice-like sound (a 130 Hz voice with its harmonics, vibrato and syllables,
// 1.5 s on and 1 s off) with pink noise under it is cleaned at both strengths.
// The copy must be lined up with the original to within 3 samples (the
// filters' delay is undone), be at least as long, keep the voice (only the
// fixed level gain moves it), have the noise between "sentences" lower
// against the voice, and sit near the voice level target, or at the peak
// ceiling. A file whose sound starts late keeps that lead.

import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { cleanDelay, cleanFilter, cleanKeys, cleanStrengthOf, CLEAN_ENGINE, decodeFilter, filterPath, isCurrent, levelGain, MODEL_PATH, VOICE_LUFS, VOICE_PEAK } from '../chain';
import { makeCleanCopy } from '../make';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

// Pure rules.
check(cleanFilter('light').includes(':mix=0.85') && !cleanFilter('light').includes('afftdn'), 'light: RNNoise blended with 15% of the original, no spectral subtraction');
check(!cleanFilter('strong').includes('mix=') && cleanFilter('strong').includes('afftdn='), 'strong: RNNoise in full, then afftdn for hiss');
check(cleanDelay('light') === 480 && cleanDelay('strong') === 1680 && cleanFilter('strong').includes('atrim=start_sample=1680') && cleanFilter('strong').includes('apad=pad_len=1680'), 'each strength undoes its own delay');
check(cleanFilter('light').startsWith('highpass=f=80,'), 'high-pass at 80 Hz first');
check(filterPath("/a b/it's:x.rnnn") === "/a b/it\\'s\\:x.rnnn", 'model path escaped for the filter parser');
check(decodeFilter(0) === 'aresample=48000:async=1000,aformat=sample_fmts=fltp:channel_layouts=mono' && decodeFilter(0.5).includes('adelay=24000S:all=1'), 'decode: 48 kHz mono, a late start becomes silence in front');
check(levelGain(-26, -10) === 6, 'a quiet voice is raised to the target', levelGain(-26, -10));
check(levelGain(-26, -4) === 3, 'never past the peak ceiling', levelGain(-26, -4));
check(levelGain(-12, -0.5) === -8, 'a loud voice is lowered to the target');
check(levelGain(-70, -40) === 0 && levelGain(Number.NEGATIVE_INFINITY, -120) === 0, 'silence is left alone');
check(levelGain(-50, -30) === 15, 'the raise is capped (a near-silent track is not blown up into noise)');
check(cleanStrengthOf({}) === 'light' && cleanStrengthOf({ enhanceLevel: 'strong' }) === 'strong' && cleanStrengthOf({ enhanceLevel: 'max' }) === 'light', 'strength from the edit, light by default');
check(cleanKeys('t1', 'light').key === `uploads/clean-sound/t1/light-${CLEAN_ENGINE}.flac` && cleanKeys('t1', 'strong').previewKey.endsWith('.m4a'), 'stored under the track, by strength and engine');
const row = { status: 'ready', engine: CLEAN_ENGINE, sourceKey: 'k', key: 'x' };
check(isCurrent(row, 'k') && !isCurrent(row, 'other') && !isCurrent({ ...row, engine: 'clean-0' }, 'k') && !isCurrent({ ...row, status: 'preparing' }, 'k'), 'a copy is current only for its file and engine');
check(fs.existsSync(MODEL_PATH) && fs.statSync(MODEL_PATH).size > 200_000, 'the RNNoise model file is there', MODEL_PATH);

// Real processing.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clean-check-'));
const RATE = 48000;
const VOICE = "(sin(2*PI*130*t+3*sin(2*PI*5*t))+0.6*sin(2*PI*260*t)+0.4*sin(2*PI*390*t)+0.3*sin(2*PI*520*t)+0.2*sin(2*PI*780*t)+0.1*sin(2*PI*1040*t))*0.08*(0.55+0.45*sin(2*PI*4*t))*lt(mod(t,2.5),1.5)";

function makeInput(file: string, leadSec = 0): void {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${VOICE}':s=${RATE}:d=12.5`, '-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=0.006:seed=3:r=${RATE}:d=12.5`,
    '-filter_complex', `[0][1]amix=inputs=2:normalize=0${leadSec ? `,atrim=start=${leadSec},asetpts=PTS-STARTPTS` : ''}`, '-ac', '1', ...(leadSec ? ['-output_ts_offset', String(leadSec)] : []), file]);
}
function samples(file: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 64 * 1024 * 1024 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}
const db = (x: Float32Array, a: number, b: number) => { let s = 0; const from = Math.round(a * RATE); const to = Math.round(b * RATE); for (let i = from; i < to; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (to - from) + 1e-20); };
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const voiceDb = (x: Float32Array) => mean([0, 1, 2, 3].map((k) => db(x, k * 2.5 + 0.2, k * 2.5 + 1.3)));
const gapDb = (x: Float32Array) => mean([0, 1, 2, 3].map((k) => db(x, k * 2.5 + 1.7, k * 2.5 + 2.4)));
/** Where `y` best lines up with `x` (positive: `y` is late), searched over +-2000 samples in the first voiced stretch. */
function lag(x: Float32Array, y: Float32Array): number {
  let best = 0; let bestV = -Infinity;
  const from = Math.round(0.3 * RATE); const n = Math.round(1.0 * RATE);
  for (let d = -2000; d <= 2000; d++) { let s = 0; for (let i = from; i < from + n; i += 2) s += x[i] * y[i + d]; if (s > bestV) { bestV = s; best = d; } }
  return best;
}
const lufsOf = (file: string) => {
  const err = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return Number(/I:\s+(-?[\d.]+) LUFS/.exec(err.slice(err.lastIndexOf('Summary:')))?.[1]);
};
/** The input through the same 80 Hz high-pass: the high-pass shifts the phase of low tones (it is not a delay), so alignment is measured against this. */
function highpassed(file: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-af', 'highpass=f=80', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 64 * 1024 * 1024 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

async function run(): Promise<void> {
  const input = path.join(dir, 'in.wav');
  makeInput(input);
  const x = samples(input);
  const hx = highpassed(input);
  for (const strength of ['light', 'strong'] as const) {
    const out = path.join(dir, strength);
    fs.mkdirSync(out);
    const made = await makeCleanCopy({ input, leadSec: 0, durationSec: 12.5, strength, outDir: out, preview: true, signal: new AbortController().signal });
    const y = samples(made.flac);
    const d = lag(hx, y);
    check(Math.abs(d) <= 3, `${strength}: lined up with the original`, d);
    check(y.length >= x.length, `${strength}: as long as the original`, { in: x.length, out: y.length });
    const gain = made.gainDb;
    const voiceMoved = voiceDb(y) - voiceDb(x) - gain;
    check(Math.abs(voiceMoved) <= 1.5, `${strength}: the voice is kept (apart from the level gain)`, { voiceMoved, gain });
    const quieter = (voiceDb(y) - gapDb(y)) - (voiceDb(x) - gapDb(x));
    check(quieter >= (strength === 'light' ? 4 : 6), `${strength}: the noise between sentences is lower against the voice`, quieter);
    const lufs = lufsOf(made.flac);
    const peakBound = Math.abs(gain - (VOICE_PEAK - made.truePeak)) < 0.05;
    check(Math.abs(lufs - VOICE_LUFS) <= 1 || peakBound, `${strength}: at the voice level target, or held by the peak ceiling`, { lufs, gain, truePeak: made.truePeak });
    check(Boolean(made.m4a && fs.statSync(made.m4a).size > 10_000), `${strength}: the preview copy was written`);
    const p = samples(made.m4a as string);
    check(Math.abs(lag(y, p)) <= 3, `${strength}: the preview copy is lined up with the export copy`, lag(y, p));
  }
  // A file whose sound starts half a second in: the copy has that half second of silence in front, like the export's decoding.
  const late = path.join(dir, 'late.mka');
  makeInput(late, 0.5);
  const outLate = path.join(dir, 'late');
  fs.mkdirSync(outLate);
  const madeLate = await makeCleanCopy({ input: late, leadSec: 0.5, durationSec: 12.5, strength: 'light', outDir: outLate, preview: false, signal: new AbortController().signal });
  const z = samples(madeLate.flac);
  check(db(z, 0, 0.45) < -80, 'a late start stays silent in front', db(z, 0, 0.45));
  check(Math.abs(lag(hx, z)) <= 3, 'a late start lines up with the take', lag(hx, z));
}

run()
  .catch((e: unknown) => { fail++; process.stdout.write(`  FAIL threw: ${(e as Error).message}\n`); })
  .finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    process.stdout.write(`clean-chain: ${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  });
