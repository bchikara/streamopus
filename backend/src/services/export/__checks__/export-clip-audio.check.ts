// Per-clip sound in the export: clip volume, fades and detached clip sounds.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-clip-audio.check.ts
//   needs: ffmpeg
//
// Asserts: how clip sound and detached rows are stored (old edits come back byte for byte, same
// fingerprint); the level curve (utils/clipGain.ts) agrees with the editor's own copy
// (frontend/lib/edit/clipGain.ts) on every point, and the export's curve with the editor's
// (frontend/lib/edit/clipAudio.ts clipCurve) on frame-aligned edits; the planner places detached
// rows on the right samples and splits overlapping ones into layers. Then real sound through the
// export path (slicePerson, applyCurve, mixAudio): a tone with clip volume and fades measured
// window by window, a detached sound moved by 1 s heard 1 s later, the loudness target still met.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { docHashOf } from '../../../utils/docHash';
import * as G from '../../../utils/clipGain';
import { sliceCuts } from '../planAudio';
import { clipCurve, detachedLayers } from '../planClipAudio';
import { frameCuts, planSources, SAMPLE_RATE, SAMPLES_PER_FRAME } from '../planTimeline';
import { measureLoudness, mixAudio, slicePerson } from '../renderAudio';
import { applyCurve } from '../renderClipAudio';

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
/** Fingerprint of OLD_DOC sanitized by the code before per-clip sound existed (commit b17e18cce). */
const OLD_HASH = 'f31a9da5c18801e58ca9320ec79a9c87';
const OLD_DOC = {
  format: 'landscape', clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }], layouts: [{ id: 'l', at: 0, kind: 'grid' }],
  sounds: [{ id: 's', src: 'https://example.com/a.mp3', name: 'Bed', at: 1, start: 0, end: 5, volume: 0.15, fadeIn: 1, duck: true, kind: 'music', anchor: 25 }],
  people: { '0123456789abcdef01234567': { volume: 1.5 } }, audio: { loudness: '-16' },
};

function schema(): void {
  const old = doc(OLD_DOC);
  check(!('audio' in old.clips[0]) && !('clip' in old.sounds[0]), 'an old edit gets no new keys');
  check(docHashOf(old) === OLD_HASH, 'an old edit keeps its fingerprint (exports made from it are not "from an earlier version")', docHashOf(old));
  const d = doc({ clips: [
    { id: 'a', start: 0, end: 10, audio: { volume: 1, fadeIn: 0, fadeOut: 0, detached: false } },
    { id: 'b', start: 10, end: 20, audio: { volume: 9, fadeIn: -1, fadeOut: 99, detached: 'yes', evil: 1 } },
    { id: 'c', start: 30, end: 40, audio: { volume: 0.5, fadeIn: 1.23456, detached: true } },
  ] });
  check(!('audio' in d.clips[0]), 'clip sound at its defaults is not stored');
  check(JSON.stringify(d.clips[1].audio) === JSON.stringify({ volume: 2, fadeOut: 30 }), 'volume held to 200%, fades to 0..30 s, odd values and keys dropped', d.clips[1].audio);
  check(JSON.stringify(d.clips[2].audio) === JSON.stringify({ volume: 0.5, fadeIn: 1.235, detached: true }), 'kept values rounded to a millisecond', d.clips[2].audio);
  const t = doc({ clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 30 }], sounds: [
    { id: 'r1', src: 'take', name: 'Sound of clip 2', at: 3, start: 25, end: 80, volume: 1, duck: true, kind: 'music', clip: 'b', anchor: 25 },
    { id: 'r2', src: 'take', name: 'Cut away', at: 4, start: 12, end: 14, volume: 1, clip: 'gone', anchor: 12 },
    { id: 'r3', src: 'https://example.com/fx.mp3', name: 'Fx', at: 4, start: 0, end: 1, volume: 1, anchor: 12 },
    { id: 'r4', src: 'take', name: 'Outside', at: 0, start: 70, end: 75, volume: 1 },
  ] });
  const [r1, r2, r3] = t.sounds;
  check(r1.src === 'take' && r1.end === 60 && r1.clip === 'b', 'a detached sound keeps its source range inside the take and the clip it came from', r1);
  check(!('duck' in r1) && !('kind' in r1), 'a detached sound is speech: never ducked, no music/effect kind');
  check(r1.at === 15, 'kept with its moment: placed where that moment plays', r1.at);
  check(r2.at === 4, 'its picture cut away: a detached sound stays where it was', r2.at);
  check(r3.at === 20, 'an effect whose moment was cut is still parked at the end (unchanged rule)', r3.at);
  check(t.sounds.length === 3, 'a detached sound outside every source is dropped');
}

async function twins(): Promise<void> {
  const F = (await import(`${FRONT}clipGain`)) as typeof G;
  const A = (await import(`${FRONT}clipAudio`)) as { clipCurve: (d: unknown) => Curve };
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  let worst = 0;
  let same = true;
  for (let k = 0; k < 200; k++) {
    let at = 0;
    const pieces: G.GainPiece[] = [];
    for (let i = 0; i < 1 + Math.floor(rnd() * 6); i++) {
      const len = 0.05 + rnd() * 8;
      const audio = rnd() < 0.3 ? undefined : { volume: rnd() < 0.3 ? 1 : rnd() * 2, fadeIn: rnd() < 0.5 ? 0 : rnd() * 5, fadeOut: rnd() < 0.5 ? 0 : rnd() * 5, detached: rnd() < 0.15 };
      pieces.push({ from: at, to: at + len, ...(audio ? { audio } : {}) });
      at += len;
    }
    const a = G.gainPoints(pieces);
    const b = F.gainPoints(pieces);
    if (JSON.stringify(a) !== JSON.stringify(b)) same = false;
    for (let s = 0; s < 50; s++) { const tt = rnd() * at; worst = Math.max(worst, Math.abs(G.gainOn(a, tt) - F.gainOn(b, tt))); }
    for (let i = 1; i < a.length; i++) if (a[i][0] < a[i - 1][0] - 1e-9) same = false;
  }
  check(same && worst === 0, 'export and editor curves are the same points, in time order, on 200 random edits', worst);
  const d = doc({ clips: [{ id: 'a', start: 0, end: 3, audio: { volume: 0.5, fadeIn: 1 } }, { id: 'b', start: 10, end: 12.5, audio: { fadeOut: 0.6 } }, { id: 'c', start: 20, end: 21, audio: { detached: true } }] });
  check(JSON.stringify(clipCurve(d)) === JSON.stringify(A.clipCurve(d)), 'on a frame-aligned edit the export curve is the editor\'s curve');
}

function curveMaths(): void {
  const c = G.gainPoints([{ from: 0, to: 4, audio: { volume: 0.5, fadeIn: 1 } }, { from: 4, to: 8, audio: { fadeOut: 2 } }, { from: 8, to: 9, audio: { detached: true } }, { from: 9, to: 10 }]);
  const at = (t: number) => G.gainOn(c, t);
  check(near(at(0), 0) && near(at(0.5), 0.25) && near(at(2), 0.5), 'fade in from silence to the clip volume over its length', [at(0), at(0.5), at(2)]);
  check(near(at(3.99), 0.5) && near(at(3.995), 0.625) && near(at(4), 0.75) && near(at(4.01), 1) && near(at(3.98), 0.5), 'a change of level at a cut is a 20 ms ramp', [at(3.98), at(4), at(4.01)]);
  check(near(at(7), 0.5) && near(at(8), 0) && near(at(8.5), 0), 'fade out to silence at the clip end; a detached clip is silent', [at(7), at(8), at(8.5)]);
  check(near(at(9), 0.5) && near(at(9.01), 1) && near(at(9.5), 1), 'the next clip comes back in over 10 ms', [at(9), at(9.01)]);
  check(G.gainPoints([{ from: 0, to: 4 }, { from: 4, to: 8, audio: {} }]).length === 0, 'no clip changes its sound: no curve, nothing to do');
  const f = G.fittedFades({ fadeIn: 3, fadeOut: 1 }, 2);
  check(near(f.fadeIn, 1.5) && near(f.fadeOut, 0.5), 'fades longer than the clip are shortened in proportion', f);
  check(near(G.levelDb(0.5), -6.0206, 1e-3) && near(G.levelDb(2), 6.0206, 1e-3), 'volume as decibels for labels');
}

function planner(): void {
  const sources = planSources({ people: [], recordingId: 'main' }, [{ people: [], recordingId: 'b2', title: 'B', at: 100000 }]);
  const d = doc({ clips: [{ start: 0, end: 30 }], sounds: [
    { id: 'x', src: 'take', name: 'x', at: 3, start: 2, end: 4, volume: 1 },
    { id: 'y', src: 'take', name: 'y', at: 4, start: 10, end: 12, volume: 0.5, fadeIn: 0.5 },
    { id: 'z', src: 'take', name: 'z', at: 29, start: 20, end: 25, volume: 1 },
  ] }, 60);
  const layers = detachedLayers(d, sources, 30 * SAMPLE_RATE);
  check(layers.length === 2, 'overlapping detached sounds go in separate layers', layers.map((l) => l.rows));
  const x = layers[0].cuts[0];
  check(x.srcSample === 2 * SAMPLE_RATE && x.destSample === 3 * SAMPLE_RATE && x.samples === 2 * SAMPLE_RATE, 'read from its source range, placed at its place in the edit, sample exact', x);
  const z = layers[0].cuts[1];
  check(layers[0].rows.join() === 'x,z' && z.samples === SAMPLE_RATE, 'a row running past the end of the edit is cut there', z);
  check(near(G.gainOn(layers[1].points, 4.25), 0.25) && near(G.gainOn(layers[1].points, 5), 0.5), 'its own volume and fades', layers[1].points);
  const e = doc({ clips: [{ start: 0, end: 30 }], sounds: [{ id: 'w', src: 'take', name: 'w', at: 1, start: 0, end: 2, volume: 1 }], sources: [] }, 60);
  check(detachedLayers(e, sources, 30 * SAMPLE_RATE)[0].source === 'main', 'the take\'s own detached sound reads the take');
}

const samplesOf = (file: string): Int16Array => { const b = fs.readFileSync(file); return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2)); };
const rms = (a: Int16Array, from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, to - from)); };
const ctxOf = (dir: string) => ({ signal: new AbortController().signal, workDir: dir });

async function realSound(dir: string): Promise<void> {
  const tone = path.join(dir, 'tone.wav');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=${SAMPLE_RATE}:duration=12`, '-af', 'volume=0.5', '-c:a', 'pcm_s16le', tone]);
  const d = doc({ clips: [{ id: 'a', start: 0, end: 4, audio: { volume: 0.5, fadeIn: 1 } }, { id: 'b', start: 4, end: 8, audio: { volume: 1.5, fadeOut: 2 } }, { id: 'c', start: 8, end: 10, audio: { detached: true } }] }, 12);
  const cuts = frameCuts(d);
  const total = cuts.reduce((s, c) => s + c.frames, 0) * SAMPLES_PER_FRAME;
  const raw = path.join(dir, 'v.cut');
  const out = path.join(dir, 'v.pcm');
  await slicePerson(tone, 1, sliceCuts(cuts), total, raw, ctxOf(dir));
  await applyCurve(raw, out, 1, clipCurve(d), ctxOf(dir));
  const plain = samplesOf(raw);
  const got = samplesOf(out);
  const ref = rms(plain, SAMPLE_RATE, 3 * SAMPLE_RATE);
  const win = (t: number) => rms(got, Math.round((t - 0.05) * SAMPLE_RATE), Math.round((t + 0.05) * SAMPLE_RATE)) / ref;
  const rows = [0.5, 2, 3.5, 5, 6.5, 7.5, 9].map((t) => [t, Math.round(win(t) * 1000) / 1000]);
  process.stdout.write(`     level over time (s, x original): ${JSON.stringify(rows)}\n`);
  check(near(win(0.5), 0.25, 0.02) && near(win(2), 0.5, 0.01) && near(win(3.5), 0.5, 0.01), 'clip 1 at 50% with a 1 s fade in: 0.25 half way, then 0.5', rows);
  check(near(win(5), 1.5, 0.02), 'clip 2 at 150%', rows);
  check(near(win(7), 0.75, 0.03), 'clip 2 half way through its 2 s fade out', rows);
  check(win(9) < 0.001, 'a detached clip is silent', rows);
  check(got.length === plain.length, 'the curve keeps the length to the sample');
  // Through the mix to the loudness target.
  const wav = path.join(dir, 'mix.wav');
  const loud = await mixAudio({ voices: [{ path: out, channels: 1, gain: 1 }], sounds: [], totalSamples: total, loudness: '-16', format: 'wav', outPath: wav }, ctxOf(dir));
  const measured = await measureLoudness(wav, ctxOf(dir));
  process.stdout.write(`     loudness: ${JSON.stringify(loud)}\n`);
  check(Boolean(loud?.reached) && measured !== null && near(measured.integrated, -16, 0.5) && measured.truePeak <= -0.9, 'the mix with clip levels still meets -16 LUFS under -1 dBTP', measured);
}

async function moved(dir: string): Promise<void> {
  // Silence with a 50 ms 1 kHz beep at 2.00 s of the take.
  const beep = path.join(dir, 'beep.wav');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=if(between(t\\,2\\,2.05)\\,0.5*sin(2*PI*1000*t)\\,0):s=${SAMPLE_RATE}:d=8`, '-c:a', 'pcm_s16le', beep]);
  const onset = (file: string) => { const a = samplesOf(file); for (let i = 0; i < a.length; i++) if (Math.abs(a[i]) > 2000) return i / SAMPLE_RATE; return -1; };
  const sources = planSources({ people: [], recordingId: 'main' });
  const place = async (at: number, name: string) => {
    const d = doc({ clips: [{ id: 'a', start: 0, end: 8, audio: { detached: true } }], sounds: [{ id: 'r', src: 'take', name: 'r', at, start: 1, end: 4, volume: 1, clip: 'a' }] }, 8);
    const total = 8 * SAMPLE_RATE;
    const [layer] = detachedLayers(d, sources, total);
    const raw = path.join(dir, `${name}.cut`);
    const out = path.join(dir, `${name}.pcm`);
    await slicePerson(beep, 1, layer.cuts, total, raw, ctxOf(dir));
    await applyCurve(raw, out, 1, layer.points, ctxOf(dir));
    return onset(out);
  };
  const atPlace = await place(1, 'same');
  const later = await place(2, 'later');
  process.stdout.write(`     beep heard at ${atPlace.toFixed(4)} s in place, ${later.toFixed(4)} s moved by 1 s\n`);
  check(near(atPlace, 2, 0.002), 'detached in place: the beep is where it was in the take', atPlace);
  check(near(later - atPlace, 1, 0.0005), 'moved 1 s later: heard exactly 1 s later', later - atPlace);
}

async function main(): Promise<void> {
  schema();
  await twins();
  curveMaths();
  planner();
  // --plan-only: everything but the real sound (no ffmpeg, no files).
  if (process.argv.includes('--plan-only')) { process.stdout.write(`\n${pass} passed, ${fail} failed\n`); process.exit(fail ? 1 : 0); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-clip-audio-'));
  try {
    await realSound(dir);
    await moved(dir);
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
