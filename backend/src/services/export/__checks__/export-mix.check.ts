// The mixer in the export: pan, the three-band EQ, ducking depth and the loudness target.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-mix.check.ts
//   needs: ffmpeg
//
// Asserts how the settings are stored (an old edit keeps its fingerprint; mix and depth are cleaned;
// the export graph without them is the one it always was), then real sound through the export's own
// functions on generated tones: pan hard left puts the energy in the left channel (mixAudio); a +12 dB
// low shelf raises a low tone by about 12 dB and leaves a mid tone alone (applyVoiceFx); ducking at a
// chosen depth lowers the music under a voice span by about that much and not outside it (mixAudio);
// the loudness targets land within 1 LU of -16 and -14 LUFS.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { docHashOf } from '../../../utils/docHash';
import { mixGraph, plannedSounds } from '../planAudio';
import { SAMPLE_RATE } from '../planTimeline';
import { measureLoudness, mixAudio } from '../renderAudio';
import { applyVoiceFx, voiceFxOf } from '../renderVoiceFx';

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
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26 });
const ctxOf = (dir: string) => ({ signal: new AbortController().signal, workDir: dir });
const P = '0123456789abcdef01234567';
/** The fingerprint export-clip-audio.check.ts holds for this edit (sanitized before the mixer existed). */
const OLD_HASH = 'f31a9da5c18801e58ca9320ec79a9c87';
const OLD_DOC = {
  format: 'landscape', clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }], layouts: [{ id: 'l', at: 0, kind: 'grid' }],
  sounds: [{ id: 's', src: 'https://example.com/a.mp3', name: 'Bed', at: 1, start: 0, end: 5, volume: 0.15, fadeIn: 1, duck: true, kind: 'music', anchor: 25 }],
  people: { [P]: { volume: 1.5 } }, audio: { loudness: '-16' },
};

/** Raw 16-bit samples of a file, interleaved as written. */
const samplesOf = (file: string) => { const b = fs.readFileSync(file); return new Int16Array(b.buffer, b.byteOffset, b.length / 2); };
/** RMS dBFS of one channel of interleaved 16-bit sound between two times. */
function rmsDb(a: Int16Array, channels: number, ch: number, from: number, to: number): number {
  let s = 0;
  const i0 = Math.round(from * SAMPLE_RATE);
  const i1 = Math.round(to * SAMPLE_RATE);
  for (let i = i0; i < i1; i++) { const v = a[i * channels + ch] / 32768; s += v * v; }
  return 10 * Math.log10(s / Math.max(1, i1 - i0) + 1e-20);
}
const pcm = (dir: string, name: string, src: string, channels = 1) => { const out = path.join(dir, `${name}.pcm`); ff(['-f', 'lavfi', '-i', src, '-f', 's16le', '-ac', String(channels), '-ar', String(SAMPLE_RATE), out]); return out; };
const toPcm = (dir: string, file: string, name: string, extra: string[] = []) => { const out = path.join(dir, `${name}.pcm`); ff(['-i', file, ...extra, '-f', 's16le', '-ac', '2', '-ar', String(SAMPLE_RATE), out]); return out; };

function schema(): void {
  check(docHashOf(doc(OLD_DOC)) === OLD_HASH, 'an edit without the mixer keeps its fingerprint');
  const d = doc({ ...OLD_DOC, people: { [P]: { mix: { pan: -2, eq: { low: 3.26, mid: 0, high: 'x' }, comp: 'medium', junk: 1 } } }, audio: { loudness: '-14', duckDb: 40 } });
  check(JSON.stringify(d.people[P].mix) === '{"pan":-1,"eq":{"low":3.5},"comp":"medium"}', 'mix cleaned: pan held to -1..1, gains to 0.5 dB, zero bands and junk dropped', d.people[P].mix);
  check(d.audio.duckDb === 24, 'duck depth held to 24 dB', d.audio);
  const plain = doc({ ...OLD_DOC, people: { [P]: { mix: { pan: 0, eq: { low: 0 } } } } });
  check(plain.people[P].mix === undefined && plain.audio.duckDb === undefined, 'default settings leave nothing stored');
  check(voiceFxOf(d, P)?.mix?.comp === 'medium' && voiceFxOf(plain, P) === undefined, 'the export treats a person only when something is set');
  const sounds = plannedSounds(doc(OLD_DOC), 30);
  const before = mixGraph([1, 0.5], sounds, 48000);
  check(mixGraph([1, 0.5], sounds, 48000, [], { pans: [undefined, 0] }) === before && before.includes('sidechaincompress=threshold=0.02:ratio=8:attack=40:release=600[ducked]'), 'no pan, no depth: the graph is the one it always was');
  check(mixGraph([1], [], 48000, [], { pans: [-1] }).includes('volume=1.000,pan=stereo|c0=1*c0+1*c1|c1=0*c0[p0]'), 'pan follows the person\'s volume');
}

async function pan(dir: string): Promise<void> {
  const voice = pcm(dir, 'pan-voice', `sine=frequency=440:sample_rate=${SAMPLE_RATE}:duration=2`);
  const total = 2 * SAMPLE_RATE;
  for (const [p, loud, quiet] of [[-1, 0, 1], [1, 1, 0]] as const) {
    const out = path.join(dir, `pan${p}.wav`);
    await mixAudio({ voices: [{ path: voice, channels: 1, gain: 1, pan: p }], sounds: [], totalSamples: total, loudness: 'raw', format: 'wav', outPath: out }, ctxOf(dir));
    const s = samplesOf(toPcm(dir, out, `pan${p}`));
    const a = rmsDb(s, 2, loud, 0.2, 1.8);
    const b = rmsDb(s, 2, quiet, 0.2, 1.8);
    check(a - b > 60, `pan hard ${p < 0 ? 'left' : 'right'}: the energy is in the ${p < 0 ? 'left' : 'right'} channel`, { loud: a.toFixed(1), other: b.toFixed(1) });
  }
}

async function lowShelf(dir: string): Promise<void> {
  const src = pcm(dir, 'eq-src', `aevalsrc='0.05*sin(2*PI*50*t)+0.05*sin(2*PI*2000*t)':s=${SAMPLE_RATE}:d=3`);
  const out = path.join(dir, 'eq-out.pcm');
  await applyVoiceFx(src, out, 1, { mix: { eq: { low: 12 } } }, ctxOf(dir));
  const tone = (file: string, f: number) => {
    const a = samplesOf(file);
    let re = 0; let im = 0;
    for (let i = SAMPLE_RATE; i < 2 * SAMPLE_RATE; i++) { const w = (2 * Math.PI * f * i) / SAMPLE_RATE; re += a[i] * Math.cos(w); im += a[i] * Math.sin(w); }
    return 20 * Math.log10(Math.hypot(re, im) + 1e-9);
  };
  const low = tone(out, 50) - tone(src, 50);
  const mid = tone(out, 2000) - tone(src, 2000);
  check(low > 10 && low < 13, '+12 dB low shelf raises a 50 Hz tone by about 12 dB', low.toFixed(2));
  check(Math.abs(mid) < 0.5, '...and leaves a 2 kHz tone where it was', mid.toFixed(2));
}

async function duck(dir: string): Promise<void> {
  const total = 8 * SAMPLE_RATE;
  // A voice talking from 2 s to 5 s, a steady music bed all along.
  const voice = pcm(dir, 'duck-voice', `aevalsrc='0.1*sin(2*PI*220*t)*between(t\\,2\\,5)':s=${SAMPLE_RATE}:d=8`);
  const bed = path.join(dir, 'bed.wav');
  ff(['-f', 'lavfi', '-i', `anoisesrc=color=pink:seed=3:amplitude=0.2:sample_rate=${SAMPLE_RATE}:duration=8`, '-c:a', 'pcm_s16le', bed]);
  const d = doc({ clips: [{ id: 'a', start: 0, end: 8 }], sounds: [{ id: 's', src: 'https://example.com/bed.wav', name: 'Bed', at: 0, start: 0, end: 8, volume: 1, duck: true, kind: 'music' }] }, 8);
  const [planned] = plannedSounds(d, 8);
  const silent = path.join(dir, 'silent.pcm');
  fs.writeFileSync(silent, Buffer.alloc(total * 2));
  const render = async (name: string, voicePath: string, duckDb?: number) => {
    const out = path.join(dir, `${name}.wav`);
    await mixAudio({ voices: [{ path: voicePath, channels: 1, gain: 1 }], sounds: [{ ...planned, path: bed }], totalSamples: total, loudness: 'raw', duckDb, format: 'wav', outPath: out }, ctxOf(dir));
    // The voice's 220 Hz taken out, so the music alone is measured.
    return samplesOf(toPcm(dir, out, name, ['-af', 'highpass=f=1000:poles=2,highpass=f=1000:poles=2']));
  };
  const alone = await render('duck-alone', silent);
  for (const depth of [6, 12]) {
    const got = await render(`duck-${depth}`, voice, depth);
    const under = rmsDb(got, 2, 0, 2.8, 4.8) - rmsDb(alone, 2, 0, 2.8, 4.8);
    const outside = rmsDb(got, 2, 0, 0.2, 1.8) - rmsDb(alone, 2, 0, 0.2, 1.8);
    check(Math.abs(-under - depth) < 2.5, `ducking ${depth} dB: the music goes down by about ${depth} dB under the voice`, under.toFixed(2));
    check(Math.abs(outside) < 0.3, `ducking ${depth} dB: untouched before anyone speaks`, outside.toFixed(2));
  }
}

async function loudness(dir: string): Promise<void> {
  const voice = pcm(dir, 'loud-voice', `aevalsrc='0.05*sin(2*PI*300*t)*(0.6+0.4*sin(2*PI*0.5*t))':s=${SAMPLE_RATE}:d=12`);
  for (const target of ['-16', '-14'] as const) {
    const out = path.join(dir, `loud${target}.m4a`);
    const r = await mixAudio({ voices: [{ path: voice, channels: 1, gain: 1 }], sounds: [], totalSamples: 12 * SAMPLE_RATE, loudness: target, format: 'm4a', outPath: out }, ctxOf(dir));
    const m = await measureLoudness(out, ctxOf(dir));
    check(Boolean(m && Math.abs(m.integrated - Number(target)) <= 1 && r?.reached), `loudness ${target} LUFS: the file lands within 1 LU`, { measured: m, reported: r });
    check(Boolean(m && m.truePeak <= -0.9), `loudness ${target} LUFS: true peak under -1 dBTP`, m?.truePeak);
  }
}

async function main(): Promise<void> {
  schema();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-mix-'));
  try {
    await pan(dir);
    await lowShelf(dir);
    await duck(dir);
    await loudness(dir);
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
