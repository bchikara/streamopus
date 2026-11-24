// Audio tools in the export: voice EQ presets, the noise gate, volume points on clips and sound rows.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-audio-tools.check.ts
//   needs: ffmpeg
//
// Asserts: how the settings are stored (an old edit comes back byte for byte with the same
// fingerprint; points and voice settings are cleaned); the export's level curve with points agrees
// with the editor's (frontend/lib/edit/clipAudio.ts) on a frame-aligned edit with speed changes. Then
// real sound through the export's own functions: each EQ preset measured on a multi-tone signal
// against its designed response, hum removal on 50 Hz hum, the gate between tone bursts over room
// noise (noise turned down, bursts and their tails kept), volume points on a clip measured window by
// window (slicePerson, shapeVoice), and a music bed with points through the mix (mixAudio).

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { docHashOf } from '../../../utils/docHash';
import * as G from '../../../utils/clipGain';
import { eqCoeffs, responseDb, type VoiceFx } from '../../../utils/voiceFx';
import { plannedSounds, sliceCuts } from '../planAudio';
import { clipCurve } from '../planClipAudio';
import { frameCuts, SAMPLE_RATE, SAMPLES_PER_FRAME } from '../planTimeline';
import { mixAudio, slicePerson } from '../renderAudio';
import { shapeVoice } from '../renderClipAudio';
import { applyVoiceFx } from '../renderVoiceFx';

type Curve = Array<[number, number]>;
const FRONT = '../../../../../frontend/lib/edit/';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`ok   ${name}\n`); } else { fail++; process.stdout.write(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) <= e;
function doc(input: unknown, duration = 60): EditDoc {
  const r = sanitizeEditDoc(input, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
/** The fingerprint export-clip-audio.check.ts holds for its OLD_DOC (sanitized before these tools existed). */
const OLD_HASH = 'f31a9da5c18801e58ca9320ec79a9c87';
const OLD_DOC = {
  format: 'landscape', clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }], layouts: [{ id: 'l', at: 0, kind: 'grid' }],
  sounds: [{ id: 's', src: 'https://example.com/a.mp3', name: 'Bed', at: 1, start: 0, end: 5, volume: 0.15, fadeIn: 1, duck: true, kind: 'music', anchor: 25 }],
  people: { '0123456789abcdef01234567': { volume: 1.5 } }, audio: { loudness: '-16' },
};
const P = '0123456789abcdef01234567';

function schema(): void {
  check(docHashOf(doc(OLD_DOC)) === OLD_HASH, 'an edit without these tools keeps its fingerprint');
  const d = doc({
    ...OLD_DOC,
    clips: [{ id: 'a', start: 0, end: 10, audio: { keys: [[5, 0.5], [2, 1], [2, 0.8], [99, 3], ['x', 1], [4, 20]] } }],
    sounds: [{ ...OLD_DOC.sounds[0], keys: [[1, 2], [3, -1]] }],
    people: { [P]: { voice: { eq: 'warm', gate: -45, extra: 1 } }, ['abcdefabcdefabcdefabcdef']: { voice: { eq: 'nope' } } },
  });
  check(JSON.stringify(d.clips[0].audio?.keys) === '[[2,0.8],[4,8],[5,0.5],[60,3]]', 'clip points: in order, one per time, held to the clip\'s source (the 60 s take) and 0..8', d.clips[0].audio);
  check(JSON.stringify(d.sounds[0].keys) === '[[1,2],[3,0]]', 'sound points kept and held', d.sounds[0].keys);
  check(JSON.stringify(d.people[P].voice) === '{"eq":"warm","gate":-45}' && d.people.abcdefabcdefabcdefabcdef.voice === undefined, 'voice settings: known preset and threshold only', d.people);
  const empty = doc({ ...OLD_DOC, clips: [{ id: 'a', start: 0, end: 10, audio: { keys: [] } }, { id: 'b', start: 20, end: 30 }] });
  check(empty.clips[0].audio === undefined && docHashOf(empty) === OLD_HASH, 'no points leaves no trace (same fingerprint)');
}

async function twins(): Promise<void> {
  const A = (await import(`${FRONT}clipAudio`)) as { clipCurve: (d: unknown) => Curve };
  const d = doc({ clips: [
    { id: 'a', start: 0, end: 3, audio: { keys: [[1, 1], [2, 0.25]] } },
    { id: 'b', start: 10, end: 16, speed: 2, audio: { volume: 1.5, fadeOut: 0.5, keys: [[11, 1], [14, 0.5]] } },
    { id: 'c', start: 20, end: 22, speed: 0.5, audio: { fadeIn: 1, keys: [[20.5, 0], [21.5, 1]] } },
  ] }, 30);
  const back = clipCurve(d);
  const front = A.clipCurve(d);
  check(back.length === front.length && back.every((p, i) => near(p[0], front[i][0], 1e-9) && near(p[1], front[i][1], 1e-9)), 'the export\'s curve with points (and 2x, 0.5x) equals the editor\'s, point by point', { back, front });
  // At 2x, the clip's point at SOURCE 14 is 2 s into the clip (which starts at 3 s of the edit).
  check(near(G.gainOn(back, 5), 0.75) && near(G.gainOn(back, 3.5), 1.5), 'at 2x a point sits at (source - start) / 2 into the clip', [G.gainOn(back, 5), G.gainOn(back, 3.5)]);
}

const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26 });
const samplesOf = (file: string): Int16Array => { const b = fs.readFileSync(file); return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2)); };
const ctxOf = (dir: string) => ({ signal: new AbortController().signal, workDir: dir });
/** The level of one frequency over a second of a mono signal, dB (single-bin DFT). */
function tone(a: Int16Array, f: number, from = SAMPLE_RATE, len = SAMPLE_RATE): number {
  let re = 0; let im = 0;
  for (let i = from; i < from + len; i++) { re += a[i] * Math.cos((2 * Math.PI * f * i) / SAMPLE_RATE); im += a[i] * Math.sin((2 * Math.PI * f * i) / SAMPLE_RATE); }
  return 20 * Math.log10((Math.hypot(re, im) * 2) / len / 32768 + 1e-12);
}
const rmsDb = (a: Int16Array, from: number, to: number) => { let s = 0; for (let i = Math.round(from * SAMPLE_RATE); i < Math.round(to * SAMPLE_RATE); i++) s += a[i] * a[i]; return 10 * Math.log10(s / ((to - from) * SAMPLE_RATE) / 32768 / 32768 + 1e-20); };
const pcm = (dir: string, name: string, src: string) => { const out = path.join(dir, `${name}.pcm`); ff(['-f', 'lavfi', '-i', src, '-f', 's16le', '-ac', '1', '-ar', String(SAMPLE_RATE), out]); return out; };

async function eq(dir: string): Promise<void> {
  const freqs = [40, 120, 300, 1000, 3000, 10000];
  const src = pcm(dir, 'tones', `aevalsrc='${freqs.map((f) => `0.05*sin(2*PI*${f}*t)`).join('+')}':s=${SAMPLE_RATE}:d=3`);
  const before = samplesOf(src);
  for (const preset of ['boost', 'warm', 'bright'] as const) {
    const out = path.join(dir, `eq_${preset}.pcm`);
    await applyVoiceFx(src, out, 1, { eq: preset }, ctxOf(dir));
    const after = samplesOf(out);
    const rows = freqs.map((f) => { const got = tone(after, f) - tone(before, f); const want = responseDb(eqCoeffs(preset, SAMPLE_RATE), f, SAMPLE_RATE); return [f, Number(got.toFixed(2)), Number(want.toFixed(2))]; });
    process.stdout.write(`     ${preset} (Hz, measured dB, designed dB): ${JSON.stringify(rows)}\n`);
    check(rows.every(([, got, want]) => Math.abs(got - want) < 0.3) && after.length === before.length, `${preset}: every band measured within 0.3 dB of its design, length kept`, rows);
  }
  const hum = pcm(dir, 'hum', `aevalsrc='0.2*sin(2*PI*220*t)+0.05*sin(2*PI*50*t)+0.02*sin(2*PI*100*t)+0.01*sin(2*PI*150*t)':s=${SAMPLE_RATE}:d=3`);
  const dehummed = path.join(dir, 'dehum.pcm');
  await applyVoiceFx(hum, dehummed, 1, { eq: 'hum50' }, ctxOf(dir));
  const h0 = samplesOf(hum);
  const h1 = samplesOf(dehummed);
  const drop = [50, 100, 150].map((f) => Number((tone(h0, f) - tone(h1, f)).toFixed(1)));
  process.stdout.write(`     hum 50/100/150 Hz taken down by ${JSON.stringify(drop)} dB; voice at 220 Hz changed ${(tone(h1, 220) - tone(h0, 220)).toFixed(2)} dB\n`);
  check(drop.every((x) => x > 30) && Math.abs(tone(h1, 220) - tone(h0, 220)) < 0.5, 'Hum removal (50 Hz): hum and harmonics down by over 30 dB, the voice kept', drop);
}

async function gate(dir: string): Promise<void> {
  // Bursts of 300 Hz (0.4 s on, 0.6 s off) over pink room noise at about -44 dBFS RMS.
  const src = pcm(dir, 'bursts', `aevalsrc='0.2*sin(2*PI*300*t)*lt(mod(t\\,1)\\,0.4)':s=${SAMPLE_RATE}:d=4[a];anoisesrc=color=pink:seed=5:amplitude=0.04:sample_rate=${SAMPLE_RATE}:duration=4[n];[a][n]amix=inputs=2:normalize=0`);
  const raw = samplesOf(src);
  const room = rmsDb(raw, 2.7, 2.95);
  const fx: VoiceFx = { gate: Math.round(room + 10) };
  const out = path.join(dir, 'gated.pcm');
  await applyVoiceFx(src, out, 1, fx, ctxOf(dir));
  const got = samplesOf(out);
  const between = room - rmsDb(got, 2.7, 2.95);
  const inside = rmsDb(raw, 2.05, 2.35) - rmsDb(got, 2.05, 2.35);
  const tail = rmsDb(raw, 2.4, 2.43) - rmsDb(got, 2.4, 2.43);
  process.stdout.write(`     room ${room.toFixed(1)} dBFS, threshold ${fx.gate}: between bursts down ${between.toFixed(1)} dB, inside ${inside.toFixed(2)} dB, first 30 ms after a burst ${tail.toFixed(2)} dB\n`);
  check(between > 25, 'between bursts the room is turned down by about 30 dB', between);
  check(Math.abs(inside) < 0.2, 'a burst passes untouched', inside);
  check(tail < 1, 'the first 30 ms after a burst are kept (no chopped endings)', tail);
}

async function clipKeys(dir: string): Promise<void> {
  const src = path.join(dir, 'sine.wav');
  ff(['-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=${SAMPLE_RATE}:duration=12`, '-af', 'volume=0.5', '-c:a', 'pcm_s16le', src]);
  // A cut at 4-6 s of the take, clip 2 at 2x with points; the first with points and a fade in.
  const d = doc({ clips: [
    { id: 'a', start: 0, end: 4, audio: { fadeIn: 0.5, keys: [[1, 1], [3, 0.25]] } },
    { id: 'b', start: 6, end: 10, speed: 2, audio: { keys: [[6, 0], [10, 1]] } },
  ] }, 12);
  const cuts = frameCuts(d);
  const total = cuts.reduce((s, c) => s + c.frames, 0) * SAMPLES_PER_FRAME;
  const raw = path.join(dir, 'k.cut');
  const plain = path.join(dir, 'k.plain');
  const out = path.join(dir, 'k.pcm');
  await slicePerson(src, 1, sliceCuts(cuts), total, raw, ctxOf(dir));
  fs.copyFileSync(raw, plain);
  const curve = clipCurve(d);
  await shapeVoice(raw, out, 1, undefined, curve, ctxOf(dir));
  const a = samplesOf(plain);
  const b = samplesOf(out);
  const at = (t: number) => 10 ** ((rmsDb(b, t - 0.02, t + 0.02) - rmsDb(a, t - 0.02, t + 0.02)) / 20);
  const rows = [0.25, 1, 2, 3, 3.8, 4.5, 5, 5.5].map((t) => [t, Number(at(t).toFixed(3)), Number(G.gainOn(curve, t).toFixed(3))]);
  process.stdout.write(`     clip points over time (s, measured, curve): ${JSON.stringify(rows)}\n`);
  check(rows.every(([, got, want]) => Math.abs(got - want) < 0.01), 'measured level follows the curve within 1% everywhere (fade with points, points at 2x)', rows);
  check(near(at(2), 0.625, 0.01) && near(at(5), 0.5, 0.01), 'half way between points: half way in level, also on the 2x clip', rows);
}

async function soundKeys(dir: string): Promise<void> {
  const wav = path.join(dir, 'bed.wav');
  ff(['-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=${SAMPLE_RATE}:duration=10`, '-af', 'volume=0.5', '-c:a', 'pcm_s16le', wav]);
  const d = doc({ clips: [{ id: 'a', start: 0, end: 8 }], sounds: [{ id: 's', src: 'https://example.com/bed.wav', name: 'Bed', at: 1, start: 2, end: 8, volume: 0.2, fadeOut: 1, kind: 'music', keys: [[3, 1], [5, 4]] }] }, 8);
  const [planned] = plannedSounds(d, 8);
  const total = 8 * SAMPLE_RATE;
  const silence = path.join(dir, 'silence.pcm');
  fs.writeFileSync(silence, Buffer.alloc(total * 2));
  const outWav = path.join(dir, 'mixed.wav');
  await mixAudio({ voices: [{ path: silence, channels: 1, gain: 1 }], sounds: [{ ...planned, path: wav }], totalSamples: total, loudness: 'raw', format: 'wav', outPath: outWav }, ctxOf(dir));
  const mono = path.join(dir, 'mixed.pcm');
  ff(['-i', outWav, '-af', 'pan=mono|c0=c0', '-f', 's16le', mono]);
  const got = samplesOf(mono);
  // ffmpeg's sine is 1/8 full scale, here halved; made stereo at -3 dB; RMS is the peak / sqrt 2.
  const ref = 20 * Math.log10(0.125 * 0.5 * Math.SQRT1_2 * Math.SQRT1_2);
  const curve = G.rowPoints(1, 6, 0.2, 0, 1, G.rowKeys(1, 2, d.sounds[0].keys));
  const rows = [1.5, 2, 3, 4, 5, 6, 6.5, 6.9].map((t) => [t, Number((10 ** ((rmsDb(got, t - 0.02, t + 0.02) - ref) / 20)).toFixed(3)), Number(G.gainOn(curve, t).toFixed(3))]);
  process.stdout.write(`     music bed with points through the mix (s, measured, curve): ${JSON.stringify(rows)}\n`);
  check(rows.every(([, m, w]) => Math.abs(m - w) <= Math.max(0.006, w * 0.02)), 'the bed rises from 20% to 80% between its points and fades out, as the preview draws it (within 2%)', rows);
  check(rmsDb(got, 0.2, 0.9) < -80, 'silent before it starts');
}

async function main(): Promise<void> {
  schema();
  await twins();
  if (process.argv.includes('--plan-only')) { process.stdout.write(`\n${pass} passed, ${fail} failed\n`); process.exit(fail ? 1 : 0); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-audio-tools-'));
  try {
    await eq(dir);
    await gate(dir);
    await clipKeys(dir);
    await soundKeys(dir);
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
