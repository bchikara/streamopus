// Voice repair and the clean-up strength slider in the export.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-repair.check.ts
//   needs: ffmpeg
//
// Asserts: how the settings are stored (an edit without them keeps its fingerprint, and its ffmpeg
// filters are the same strings as before; amounts are held to their ranges); the clean-up amounts
// (40 is the old light and 80 the old strong, filter for filter; a person's own strength wins).
// Then real sound through the export's own function (applyVoiceFx), measured: de-ess on sibilant
// bursts between words, room echo on words with an aecho tail, mouth clicks on a tone with clicks,
// each at several amounts, and each leaving the words themselves alone; a stereo voice runs too.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { docHashOf } from '../../../utils/docHash';
import { voiceFilter, type VoiceFx } from '../../../utils/voiceFx';
import { cleanDelay, cleanFilter, cleanStrengthFor, cleanStrengthOf, isStrength, MODEL_PATH, filterPath, strengthKey } from '../../cleanSound/chain';
import { SAMPLE_RATE } from '../planTimeline';
import { applyVoiceFx, personFilter, voiceFxOf } from '../renderVoiceFx';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`ok   ${name}\n`); } else { fail++; process.stdout.write(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
function doc(input: unknown, duration = 60): EditDoc {
  const r = sanitizeEditDoc(input, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
/** export-audio-tools.check.ts's OLD_DOC and its fingerprint (from before these tools existed). */
const OLD_HASH = 'f31a9da5c18801e58ca9320ec79a9c87';
const OLD_DOC = {
  format: 'landscape', clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }], layouts: [{ id: 'l', at: 0, kind: 'grid' }],
  sounds: [{ id: 's', src: 'https://example.com/a.mp3', name: 'Bed', at: 1, start: 0, end: 5, volume: 0.15, fadeIn: 1, duck: true, kind: 'music', anchor: 25 }],
  people: { '0123456789abcdef01234567': { volume: 1.5 } }, audio: { loudness: '-16' },
};
const P = '0123456789abcdef01234567';
const Q = 'abcdefabcdefabcdefabcdef';

function schema(): void {
  check(docHashOf(doc(OLD_DOC)) === OLD_HASH, 'an edit without the new fields keeps its fingerprint');
  const old = doc({ ...OLD_DOC, people: { [P]: { voice: { eq: 'warm', gate: -45 } } }, audio: { loudness: '-16', enhance: true, enhanceLevel: 'strong' } });
  check(JSON.stringify(old.people[P].voice) === '{"eq":"warm","gate":-45}' && JSON.stringify(old.audio) === '{"loudness":"-16","enhance":true,"enhanceLevel":"strong"}', 'an old voice and clean-up setting come back exactly as they were', old);
  const d = doc({ ...OLD_DOC, people: { [P]: { voice: { deess: 250, dereverb: 33.4, declick: 0, clean: 47 } }, [Q]: { voice: { clean: 2, deess: 'x' } } }, audio: { loudness: '-16', enhance: true, enhanceAmount: 63 } });
  check(JSON.stringify(d.people[P].voice) === '{"deess":100,"dereverb":33,"clean":50}' && JSON.stringify(d.people[Q].voice) === '{"clean":0}', 'repair amounts held to 1..100 (0 is off), a clean-up strength to tens (2 rounds to 0: as recorded)', d.people);
  check(d.audio.enhanceAmount === 60 && doc({ ...OLD_DOC, audio: { loudness: '-16', enhanceAmount: 3 } }).audio.enhanceAmount === 0 && doc({ ...OLD_DOC, audio: { loudness: '-16', enhanceAmount: -5 } }).audio.enhanceAmount === undefined, 'the edit\'s clean-up amount kept in tens (0 = as recorded), nonsense dropped', d.audio);

  // The ffmpeg graph of an edit without repair is the same string it was before (EQ biquads, then agate).
  const plain: VoiceFx = { eq: 'boost', gate: -45 };
  const f = personFilter(plain);
  check(f === voiceFilter({ eq: 'boost', gate: -45 }, SAMPLE_RATE) && /^(biquad=[^,]+,){3}agate=[^,]+$/.test(f), 'no repair: the same EQ-then-gate filter string as before', f);
  check(voiceFxOf(doc({ ...OLD_DOC, people: { [P]: { voice: { clean: 60 } } } }), P) === undefined, 'a person with only a clean-up strength gets no filter pass');
  const all = voiceFilter({ eq: 'boost', deess: 40, dereverb: 40, declick: 40, gate: -45 }, SAMPLE_RATE);
  const order = ['adeclick', 'biquad', 'sidechaincompress', 'sidechaingate', 'agate'].map((n) => all.indexOf(n));
  check(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])), 'order: mouth clicks, EQ, de-ess, room echo, gate', order);
}

function cleanAmounts(): void {
  const m = filterPath(MODEL_PATH);
  // The two strings the chain made before the slider (chain.ts as of clean-1): light and strong.
  const light = `highpass=f=80,arnndn=m=${m}:mix=0.85,atrim=start_sample=480,asetpts=PTS-STARTPTS,apad=pad_len=480`;
  const strong = `highpass=f=80,arnndn=m=${m},afftdn=nr=12:nf=-60:tn=1,atrim=start_sample=1680,asetpts=PTS-STARTPTS,apad=pad_len=1680`;
  check(strengthKey(40) === 'light' && strengthKey(80) === 'strong' && cleanFilter('light') === light && cleanFilter('strong') === strong, '40% is the old light and 80% the old strong, filter for filter (stored copies are reused)');
  check(cleanFilter('a10').includes('mix=0.2') && cleanFilter('a60') === light.replace(':mix=0.85', '') && cleanFilter('a100').includes('afftdn=nr=24'), 'the amounts: blend up to 60, then the hiss pass growing');
  check(cleanDelay('a60') === 480 && cleanDelay('a70') === 1680, 'each amount undoes its own delay');
  check(isStrength('a60') && isStrength('a100') && !isStrength('a40') && !isStrength('a65') && !isStrength('a5') && !isStrength('max'), 'stored names: light, strong, a<tens> (never a second name for 40 or 80)');
  check(cleanStrengthOf({}) === 'light' && cleanStrengthOf({ enhanceLevel: 'strong' }) === 'strong' && cleanStrengthOf({ enhanceLevel: 'strong', enhanceAmount: 60 }) === 'a60', 'the edit\'s strength: the slider amount, else the old level');
  const d = doc({ ...OLD_DOC, people: { [P]: { voice: { clean: 90 } } }, audio: { loudness: '-16', enhance: true } });
  check(cleanStrengthFor(d, P) === 'a90' && cleanStrengthFor(d, Q) === 'light', 'a person\'s own strength wins; others use the edit\'s');
}

const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26 });
const samplesOf = (file: string): Int16Array => { const b = fs.readFileSync(file); return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2)); };
const ctxOf = (dir: string) => ({ signal: new AbortController().signal, workDir: dir });
const pcm = (dir: string, name: string, graph: string, channels = 1) => { const out = path.join(dir, `${name}.pcm`); ff(['-filter_complex', graph, '-f', 's16le', '-ac', String(channels), '-ar', String(SAMPLE_RATE), out]); return out; };
const rmsDb = (a: Int16Array, from: number, to: number, stride = 1) => {
  let s = 0; let n = 0;
  for (let i = Math.round(from * SAMPLE_RATE) * stride; i < Math.round(to * SAMPLE_RATE) * stride; i++) { s += a[i] * a[i]; n++; }
  return 10 * Math.log10(s / n / 32768 / 32768 + 1e-20);
};
/** The mean over seconds 1, 2 and 3 of a window (from, to) inside each second. */
const each = (a: Int16Array, from: number, to: number, stride = 1) => [1, 2, 3].reduce((s, k) => s + rmsDb(a, k + from, k + to, stride), 0) / 3;
const highBand = (dir: string, file: string, name: string) => { const out = path.join(dir, `${name}.hp.pcm`); ff(['-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '1', '-i', file, '-af', 'highpass=f=5000:poles=2,highpass=f=5000:poles=2', '-f', 's16le', out]); return samplesOf(out); };
const run = async (dir: string, src: string, name: string, fx: VoiceFx, channels = 1) => { const out = path.join(dir, `${name}.pcm`); await applyVoiceFx(src, out, channels, fx, ctxOf(dir)); return out; };

const WORDS = `aevalsrc='(0.12*sin(2*PI*180*t)+0.06*sin(2*PI*540*t)+0.03*sin(2*PI*1500*t))*lt(mod(t\\,1)\\,0.4)':s=${SAMPLE_RATE}:d=4`;

async function deess(dir: string): Promise<void> {
  // Words (0-0.4 s of each second), and an S (white noise above 6 kHz) from 0.5 to 0.6 s.
  const src = pcm(dir, 'sibilant', `${WORDS}[w];anoisesrc=color=white:seed=5:amplitude=0.3:sample_rate=${SAMPLE_RATE}:duration=4,highpass=f=6000,highpass=f=6000,volume='lt(mod(t\\,1)\\,0.6)*gte(mod(t\\,1)\\,0.5)':eval=frame[s];[w][s]amix=inputs=2:normalize=0`);
  const s0 = each(highBand(dir, src, 'sib0'), 0.51, 0.59);
  const w0 = each(samplesOf(src), 0.1, 0.35);
  const rows: number[][] = [];
  for (const amount of [20, 40, 70, 100]) {
    const out = await run(dir, src, `deess${amount}`, { deess: amount });
    rows.push([amount, Number((s0 - each(highBand(dir, out, `sib${amount}`), 0.51, 0.59)).toFixed(1)), Number((each(samplesOf(out), 0.1, 0.35) - w0).toFixed(2))]);
  }
  process.stdout.write(`     de-ess (amount, S above 5 kHz down dB, words changed dB): ${JSON.stringify(rows)}\n`);
  check(rows.every((r, i) => r[1] > 6 && (i === 0 || r[1] > rows[i - 1][1])), 'de-ess: the S is turned down by more than 6 dB, more as the amount rises', rows);
  check(rows.every((r) => Math.abs(r[2]) < 0.3), 'de-ess: the words are left alone (within 0.3 dB)', rows);
}

async function dereverb(dir: string): Promise<void> {
  const taps = [23, 41, 59, 83, 107, 131, 163, 197, 239, 281, 331, 389, 449];
  // A room of about RT60 0.5 s made from aecho taps decaying 60 dB in half a second.
  const src = pcm(dir, 'room', `${WORDS},aecho=1:0.6:${taps.join('|')}:${taps.map((d) => Math.exp((-6.9 * d) / 500).toFixed(3)).join('|')}`);
  const raw = samplesOf(src);
  const t0 = each(raw, 0.5, 0.7);
  const w0 = each(raw, 0.1, 0.35);
  const rows: number[][] = [];
  for (const amount of [20, 40, 70, 100]) {
    const got = samplesOf(await run(dir, src, `echo${amount}`, { dereverb: amount }));
    rows.push([amount, Number((t0 - each(got, 0.5, 0.7)).toFixed(1)), Number((each(got, 0.1, 0.35) - w0).toFixed(2)), Number((each(raw, 0.4, 0.5) - each(got, 0.4, 0.5)).toFixed(1))]);
  }
  process.stdout.write(`     room echo (amount, tail 100-300 ms after a word down dB, words changed dB, first 100 ms down dB): ${JSON.stringify(rows)}\n`);
  check(rows.every((r, i) => r[1] > 0.5 && (i === 0 || r[1] > rows[i - 1][1])) && rows[rows.length - 1][1] > 10, 'room echo: the tail after each word is shorter, more as the amount rises (over 10 dB at 100)', rows);
  check(rows.every((r) => Math.abs(r[2]) < 0.3), 'room echo: the words are left alone (within 0.3 dB)', rows);
}

async function declick(dir: string): Promise<void> {
  // A voiced tone with a mouth click every 125 ms, 6 and 12 samples long, at -16 dBFS, and the same tone without them.
  const tone = `0.2*sin(2*PI*220*t)+0.05*sin(2*PI*660*t)`;
  const clicked = pcm(dir, 'clicks', `aevalsrc='${tone}+0.15*lt(mod(t+0.1\\,0.25)\\,0.000125)+0.15*lt(mod(t+0.225\\,0.25)\\,0.00025)':s=${SAMPLE_RATE}:d=4`);
  const clean = samplesOf(pcm(dir, 'noclicks', `aevalsrc='${tone}':s=${SAMPLE_RATE}:d=4`));
  const clickDb = (a: Int16Array) => { let s = 0; for (let i = SAMPLE_RATE; i < 3 * SAMPLE_RATE; i++) { const d = a[i] - clean[i]; s += d * d; } return 10 * Math.log10(s / (2 * SAMPLE_RATE) / 32768 / 32768 + 1e-20); };
  const before = clickDb(samplesOf(clicked));
  const rows: number[][] = [];
  for (const amount of [20, 40, 70, 100]) rows.push([amount, Number((before - clickDb(samplesOf(await run(dir, clicked, `declick${amount}`, { declick: amount })))).toFixed(1))]);
  const toneOnly = samplesOf(await run(dir, path.join(dir, 'noclicks.pcm'), 'declickclean', { declick: 100 }));
  const harm = clickDb(toneOnly);
  // Words over room noise, no clicks: what the strongest setting changes (error against the input, below the voice).
  const noisy = pcm(dir, 'noisywords', `${WORDS}[w];anoisesrc=color=pink:seed=3:amplitude=0.01:sample_rate=${SAMPLE_RATE}:duration=4[n];[w][n]amix=inputs=2:normalize=0`);
  const nx = samplesOf(noisy);
  const ny = samplesOf(await run(dir, noisy, 'declicknoisy', { declick: 100 }));
  let e = 0; let v = 0;
  for (let i = SAMPLE_RATE; i < 3 * SAMPLE_RATE; i++) { e += (ny[i] - nx[i]) ** 2; v += nx[i] ** 2; }
  const speechHarm = 10 * Math.log10(e / v + 1e-20);
  process.stdout.write(`     mouth clicks (amount, click energy down dB): ${JSON.stringify(rows)}; at 100 the change to a clean tone is ${harm.toFixed(1)} dBFS, to clickless words over room noise ${speechHarm.toFixed(1)} dB under the voice\n`);
  check(rows.every((r, i) => r[1] > 1 && (i === 0 || r[1] >= rows[i - 1][1])) && rows[rows.length - 1][1] > 20, 'mouth clicks: the clicks lose energy, more as the amount rises (over 20 dB at 100)', rows);
  check(harm < -50 && speechHarm < -30, 'mouth clicks: a voice without clicks is left nearly as it is', { harm, speechHarm });
}

async function stereo(dir: string): Promise<void> {
  const src = pcm(dir, 'stereo', `${WORDS},pan=stereo|c0=c0|c1=0.5*c0`, 2);
  const got = samplesOf(await run(dir, src, 'stereo-all', { deess: 50, dereverb: 50, declick: 50, eq: 'boost', gate: -50 }, 2));
  check(got.length === samplesOf(src).length, 'a stereo voice runs through every tool and keeps its length', { in: samplesOf(src).length, out: got.length });
}

async function main(): Promise<void> {
  schema();
  cleanAmounts();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-repair-check-'));
  try {
    await deess(dir);
    await dereverb(dir);
    await declick(dir);
    await stereo(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`check crashed: ${(err as Error).stack ?? err}\n`);
  process.exit(1);
});
