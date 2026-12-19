// Standalone check for auto-align of several files of one moment
// (services/multitrack/syncMath.ts, syncPlan.ts), on generated sound.
//
//   run (from backend/):  npx tsx src/services/multitrack/__checks__/multitrack-sync.check.ts
//
// Asserts: known offsets are found to within 1 ms, positive and negative,
// through noise, a different gain and tone, and for a much shorter file; a
// 48 kHz vs 47.99 kHz clock drift is measured (about 208 ppm) and the place
// still holds at the end of the file; unrelated sound is "not found", never a
// wrong offset; two mics that never heard each other are placed through the
// call recording; the padding maths of the built take.

import { arrayReader, measurePair, SYNC_RATE } from '../syncMath';
import { alignPlan, padSamples, syncFiles } from '../syncPlan';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const R = SYNC_RATE;

/** Deterministic random numbers. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** Speech-like sound: bursts of coloured noise (syllables) with pauses, varying loudness. */
function speech(seconds: number, seed: number): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(Math.round(seconds * R));
  let i = 0; let lp = 0; let lp2 = 0;
  while (i < out.length) {
    const burst = Math.round((0.08 + r() * 0.35) * R);
    const gap = Math.round((0.03 + r() * (r() < 0.15 ? 1.2 : 0.25)) * R);
    const amp = 0.05 + r() * 0.4;
    const tone = 0.15 + r() * 0.5;
    for (let n = 0; n < burst && i < out.length; n++, i++) {
      lp += tone * ((r() * 2 - 1) - lp);
      lp2 += 0.5 * (lp - lp2);
      out[i] = amp * lp2 * Math.sin((Math.PI * n) / burst);
    }
    i += gap;
  }
  return out;
}

/** `src` from `from` seconds for `len` seconds, read `q` times faster (q != 1 = another clock), with gain, noise and a duller tone. */
function take(src: Float32Array, from: number, len: number, o: { q?: number; gain?: number; noise?: number; dull?: number; seed?: number } = {}): Float32Array {
  const q = o.q ?? 1; const gain = o.gain ?? 1; const r = rng(o.seed ?? 7);
  const out = new Float32Array(Math.round(len * R));
  let lp = 0;
  for (let n = 0; n < out.length; n++) {
    const x = (from + (n / R) * q) * R;
    const i = Math.floor(x); const f = x - i;
    let v = i >= 0 && i + 1 < src.length ? src[i] * (1 - f) + src[i + 1] * f : 0;
    if (o.dull) { lp += o.dull * (v - lp); v = lp; }
    out[n] = gain * v + (o.noise ?? 0) * (r() * 2 - 1);
  }
  return out;
}

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const ms = (s: number) => Math.round(s * 1e5) / 100;

const S = speech(260, 1);
const A = arrayReader(take(S, 10, 230), R);

// Positive offset: B starts 2.345 s after A.
{
  const r = measurePair(A, arrayReader(take(S, 12.345, 190), R));
  check(r.found && near(r.map.start, 2.345, 0.001), 'positive offset within 1 ms', { start: r.map.start, found: r.found });
  check(r.found && Math.abs(r.driftPpm) < 5, 'no drift reported on one clock', r.driftPpm);
  check(r.confidence >= 0.8, 'clear match is high confidence', r.confidence);
}
// Negative offset: B started 4.5 s before A.
{
  const r = measurePair(A, arrayReader(take(S, 5.5, 200), R));
  check(r.found && near(r.map.start, -4.5, 0.001), 'negative offset within 1 ms', { start: r.map.start, found: r.found });
}
// Noise, a fifth of the level and a duller tone (a camera across the room).
{
  const r = measurePair(A, arrayReader(take(S, 41.0101, 150, { gain: 0.2, noise: 0.02, dull: 0.35, seed: 3 }), R));
  check(r.found && near(r.map.start, 31.0101, 0.001), 'noise, gain and tone within 1 ms', { start: r.map.start, found: r.found, ms: ms(r.map.start - 31.0101) });
}
// A much shorter file (40 s) somewhere in the middle.
{
  const r = measurePair(A, arrayReader(take(S, 120.5, 40), R));
  check(r.found && near(r.map.start, 110.5, 0.001), 'short file within 1 ms', { start: r.map.start, found: r.found });
  const back = measurePair(arrayReader(take(S, 120.5, 40), R), A);
  check(back.found && near(back.map.start, -110.5, 0.001), 'long file on a short one: negative', { start: back.map.start });
}
// Unrelated sound: never a wrong offset.
{
  const other = arrayReader(take(speech(200, 99), 0, 200), R);
  const r = measurePair(A, other);
  check(!r.found, 'unrelated sound is not found', { start: r.map.start, coarse: r.coarse });
  check(r.coarse.psr < 8, 'unrelated sound stays under the coarse bar', r.coarse);
  // Even if the coarse stage were fooled, the fine checks must not agree on a place.
  const fooled = measurePair(A, other, undefined, { lag: 5, rho: 1, psr: 100 });
  check(!fooled.found, 'a fooled coarse stage is caught by the fine checks', fooled.windows);
  const noise = arrayReader(take(new Float32Array(10), 0, 120, { noise: 0.1, seed: 11 }), R);
  check(!measurePair(A, noise).found, 'plain noise is not found');
  const silent = arrayReader(new Float32Array(60 * R), R);
  check(!measurePair(A, silent).found, 'silence is not found');
}
// Drift: one device's clock at 47.99 kHz against 48 kHz, over 10 minutes.
{
  const long = speech(660, 5);
  const q = 48000 / 47990;
  const a = arrayReader(take(long, 20, 620), R);
  const b = arrayReader(take(long, 23.21, 600, { q, gain: 0.5, noise: 0.005, seed: 4 }), R);
  const r = measurePair(a, b);
  check(r.found && near(r.driftPpm, (q - 1) * 1e6, 3), 'drift measured in ppm', { ppm: r.driftPpm, want: (q - 1) * 1e6 });
  // Where B's last minute lands on A, with the rate applied: within 1 ms.
  const tB = 580;
  const want = 3.21 + tB * q;
  check(r.found && near(r.map.start + r.map.k * tB, want, 0.001), 'place holds at the end with drift', { got: r.map.start + r.map.k * tB, want });
}
// Two remote mics that never heard each other, placed through the call recording.
{
  const p1 = speech(200, 21); const p2 = speech(200, 22);
  const call = new Float32Array(p1.length);
  for (let i = 0; i < call.length; i++) call[i] = 0.5 * p1[i] + 0.5 * p2[i];
  const res = syncFiles([
    { id: 'call', reader: arrayReader(take(call, 3, 190, { noise: 0.003, dull: 0.5 }), R) },
    { id: 'mic1', reader: arrayReader(take(p1, 1.25, 195), R) },
    { id: 'mic2', reader: arrayReader(take(p2, 7.8, 185), R) },
    { id: 'stray', reader: arrayReader(take(speech(150, 77), 0, 150), R) },
  ]);
  const at = (id: string) => res.placements.find((p) => p.id === id);
  check(res.reference === 'call', 'the file everyone matched is the reference', res.reference);
  check(Boolean(at('mic1')?.found) && near(at('mic1')?.map.start ?? 0, -1.75, 0.001), 'mic 1 placed via the call', at('mic1'));
  check(Boolean(at('mic2')?.found) && near(at('mic2')?.map.start ?? 0, 4.8, 0.001), 'mic 2 placed via the call', at('mic2'));
  check(at('stray')?.found === false && at('stray')?.map.start === 0, 'an unrelated file is left unplaced', at('stray'));
}
// Padding maths: everything moves so the earliest file starts at 0; nudges add on top; drift stretches.
{
  const plan = alignPlan([
    { id: 'a', durationSec: 100, map: { start: 0, k: 1 } },
    { id: 'b', durationSec: 50, map: { start: -2.5, k: 1 } },
    { id: 'c', durationSec: 600, map: { start: 3, k: 1.0002 } },
    { id: 'd', durationSec: 600, map: { start: 1, k: 1 + 1e-7 } },
  ]);
  const f = (id: string) => plan.files.find((x) => x.id === id)!;
  check(f('b').padSec === 0 && f('a').padSec === 2.5 && f('c').padSec === 5.5, 'earliest file starts the take, the rest padded', plan.files);
  check(f('c').k === 1.0002 && near(f('c').endSec, 5.5 + 600.12, 1e-9), 'drift stretches the file', f('c'));
  check(f('d').k === 1, 'drift under 1 ms over the file is left alone', f('d'));
  check(near(plan.durationSec, 605.62, 1e-9), 'take is as long as its longest placed file', plan.durationSec);
  const nudged = alignPlan([
    { id: 'a', durationSec: 10, map: { start: 0, k: 1 } },
    { id: 'b', durationSec: 10, map: { start: 0.5, k: 1 }, nudgeSec: -0.6 },
  ]);
  check(nudged.files[0].padSec === 0.1 && nudged.files[1].padSec === 0, 'a nudge before the start moves the origin', nudged.files);
  check(padSamples(1.234, 48000) === 59232 && padSamples(-1, 48000) === 0, 'padding in whole samples');
}

// Sound switched on and off at a steady rate (a beat): every lag matches the loudness envelope about as well, so
// the waveforms decide (syncMath.ts waveformLag); an unrelated gated sound with the same rhythm is still not found.
{
  const gated = (seconds: number, seed: number, lead: number): Float32Array => {
    const rnd = rng(seed);
    const out = new Float32Array(Math.round(seconds * R));
    for (let i = 0; i < out.length; i++) { const t = i / R - lead; out[i] = (rnd() * 2 - 1) * ((t * 2.3) % 1 < 0.45 && t >= 0 ? 0.6 : 0.02); }
    return out;
  };
  const base = gated(45, 21, 0);
  const shifted = new Float32Array(Math.round(46 * R));
  shifted.set(base.subarray(0, shifted.length - Math.round(1.234 * R)), Math.round(1.234 * R));
  const r = measurePair(arrayReader(shifted, R), arrayReader(base, R));
  check(r.found && near(r.map.start, 1.234, 0.001), 'a steady beat is placed by its waveform', { found: r.found, start: r.map.start, reason: r.reason });
  const other = measurePair(arrayReader(base, R), arrayReader(gated(45, 99, 0.1), R));
  check(!other.found, 'a different sound with the same beat is not placed');
}

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
