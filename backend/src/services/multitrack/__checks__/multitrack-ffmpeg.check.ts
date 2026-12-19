// Real-ffmpeg check for multitrack import (services/multitrack/syncAudio.ts,
// alignRender.ts with syncPlan.ts). Needs ffmpeg on PATH; writes tiny files
// to a temp folder and removes them.
//
//   run (from backend/):  npx tsx src/services/multitrack/__checks__/multitrack-ffmpeg.check.ts
//
// Asserts: a WAV and an MP4 (picture, AAC at 44.1 kHz) made from one sound,
// the MP4's sound 1.234 s later, are placed within 1 ms; after both are
// written at their places the take's tracks line up (measured again, under
// 1 ms apart); a 47.99 kHz clock is measured, corrected, and lines up at the
// start and the end; the rate steps are good to 0.1 ppm.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { decodeForSync, rawReader } from '../syncAudio';
import { measurePair, SYNC_RATE } from '../syncMath';
import { alignPlan, syncFiles } from '../syncPlan';
import { rateSteps, renderArgs, runFfmpeg } from '../alignRender';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** Speech-like bursts at `rate`; `q` reads the same sound on a different clock. */
function speech(seconds: number, rate: number, seed: number, q = 1, lead = 0): Float32Array {
  const base = 16000;
  const r = rng(seed);
  const src = new Float32Array(Math.round((seconds * q + 2) * base));
  let i = 0; let lp = 0; let lp2 = 0;
  while (i < src.length) {
    const burst = Math.round((0.08 + r() * 0.35) * base);
    const gap = Math.round((0.03 + r() * 0.3) * base);
    const amp = 0.05 + r() * 0.4; const tone = 0.15 + r() * 0.5;
    for (let n = 0; n < burst && i < src.length; n++, i++) { lp += tone * ((r() * 2 - 1) - lp); lp2 += 0.5 * (lp - lp2); src[i] = amp * lp2 * Math.sin((Math.PI * n) / burst); }
    i += gap;
  }
  const out = new Float32Array(Math.round((seconds + lead) * rate));
  const pad = Math.round(lead * rate);
  for (let n = pad; n < out.length; n++) {
    const x = (((n - pad) / rate) * q) * base;
    const j = Math.floor(x); const f = x - j;
    out[n] = j + 1 < src.length ? src[j] * (1 - f) + src[j + 1] * f : 0;
  }
  return out;
}

function writeWav(file: string, s: Float32Array, rate: number): void {
  const data = Buffer.alloc(s.length * 2);
  for (let i = 0; i < s.length; i++) data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s[i] * 32767))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

async function reader(dir: string, file: string) {
  const raw = path.join(dir, `${path.basename(file)}.raw`);
  await decodeForSync(file, raw);
  return rawReader(raw);
}

async function main(): Promise<void> {
  for (const [sr, k] of [[48000, 48000 / 47990], [44100, 0.99993], [48000, 1.00005]] as const) {
    const { x1, x2 } = rateSteps(sr, k);
    check(Math.abs((sr * sr) / (x1 * x2) / k - 1) < 1e-7, `rate steps within 0.1 ppm (${sr}, ${k})`, { x1, x2 });
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-check-'));
  try {
    // One sound: a mic WAV at 48 kHz, and a camera MP4 whose sound starts 1.234 s later, at 44.1 kHz.
    const mic = path.join(dir, 'mic.wav');
    writeWav(mic, speech(40, 48000, 3), 48000);
    const camSound = path.join(dir, 'cam-sound.wav');
    writeWav(camSound, speech(40, 48000, 3, 1, 1.234), 48000);
    const cam = path.join(dir, 'cam.mp4');
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10', '-i', camSound, '-shortest',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '44100', '-b:a', '96k', cam]);
    fs.unlinkSync(camSound);

    const rm = await reader(dir, mic); const rc = await reader(dir, cam);
    const res = syncFiles([{ id: 'mic', reader: rm }, { id: 'cam', reader: rc }]);
    const pc = res.placements.find((p) => p.id === 'cam')!;
    const pm = res.placements.find((p) => p.id === 'mic')!;
    const camOnMic = pc.map.start - pm.map.start;
    check(pc.found && pm.found && near(camOnMic, -1.234, 0.001), 'camera found 1.234 s early within 1 ms', { camOnMic, ref: res.reference });
    process.stdout.write(`  measured ${(camOnMic * 1000).toFixed(3)} ms (want -1234.000), confidence ${pc.confidence}\n`);
    rm.close(); rc.close();

    // Written at their places, they line up. Both get 0.5 s more, so the picture path is padded too.
    const plan = alignPlan([
      { id: 'mic', durationSec: 40, map: pm.map },
      { id: 'cam', durationSec: 41.234, map: pc.map },
    ]);
    const fm = plan.files.find((f) => f.id === 'mic')!; const fc = plan.files.find((f) => f.id === 'cam')!;
    check(near(fm.padSec, 1.234, 0.001) && fc.padSec === 0, 'the mic is padded by the gap', plan.files);
    const outMic = renderArgs(mic, path.join(dir, 'mic-aligned'), { picture: false, hasAudio: true, sampleRate: 48000, audioCodec: 'pcm_s16le', padSec: fm.padSec + 0.5, k: 1 });
    const outCam = renderArgs(cam, path.join(dir, 'cam-aligned'), { picture: true, hasAudio: true, sampleRate: 44100, audioCodec: 'aac', padSec: fc.padSec + 0.5, k: 1 });
    await runFfmpeg(outMic.args); await runFfmpeg(outCam.args);
    check(outMic.ext === 'wav' && outCam.ext === 'mp4', 'WAV stays WAV, a camera becomes MP4');
    const am = await reader(dir, path.join(dir, 'mic-aligned.wav')); const ac = await reader(dir, path.join(dir, 'cam-aligned.mp4'));
    const after = measurePair(am, ac);
    check(after.found && near(after.map.start, 0, 0.001), 'built take: tracks line up within 1 ms', { ms: after.map.start * 1000 });
    process.stdout.write(`  built take: tracks ${(after.map.start * 1000).toFixed(3)} ms apart\n`);
    am.close(); ac.close();

    // Drift: a recorder on a 47.99 kHz clock, 150 s, against 48 kHz.
    const q = 48000 / 47990;
    const ref = path.join(dir, 'ref.wav'); const slow = path.join(dir, 'slow.wav');
    writeWav(ref, speech(150, 48000, 9), 48000);
    writeWav(slow, speech(150, 48000, 9, q, 0.3), 48000);
    const rr = await reader(dir, ref); const rs = await reader(dir, slow);
    const d = measurePair(rr, rs);
    check(d.found && near(d.driftPpm, (q - 1) * 1e6, 5), 'drift measured on real files', { ppm: d.driftPpm });
    rr.close(); rs.close();
    const outSlow = renderArgs(slow, path.join(dir, 'slow-fixed'), { picture: false, hasAudio: true, sampleRate: 48000, audioCodec: 'pcm_s16le', padSec: 0, k: d.map.k });
    await runFfmpeg(outSlow.args);
    const fixed = await reader(dir, path.join(dir, 'slow-fixed.wav'));
    const rr2 = await reader(dir, ref);
    const fd = measurePair(rr2, fixed);
    const endErr = fd.map.start + fd.map.k * 140 - (d.map.start + 140);
    check(fd.found && Math.abs(fd.driftPpm) < 3, 'corrected file has no drift left', { ppm: fd.driftPpm });
    check(fd.found && near(fd.map.start, d.map.start, 0.001) && near(endErr, 0, 0.001), 'corrected file lines up at start and end within 1 ms', { start: fd.map.start, want: d.map.start, endErr });
    process.stdout.write(`  drift ${d.driftPpm} ppm; after correction ${fd.driftPpm} ppm, end error ${(endErr * 1000).toFixed(3)} ms\n`);
    fixed.close(); rr2.close();
    check(SYNC_RATE === 16000, 'sync rate');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main().catch((e) => { process.stdout.write(`  FAIL ${(e as Error).message}\n0 passed, 1 failed\n`); process.exit(1); });
