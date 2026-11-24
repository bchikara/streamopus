/**
 * A voiceover recorded in the editor, through the real export sound path
 * (planAudio.ts plannedSounds + quietRanges, renderAudio.ts mixAudio, ffmpeg):
 * a person speaking a 300 Hz tone for 6 s and a 1 kHz voiceover placed at 2 s
 * for 3 s. With "replace" the person is silent from 2 s to 5 s and back after;
 * without it both are heard. Each tone is measured in 50 ms windows (Goertzel)
 * on the finished WAV, and the voiceover's first sound is found to the
 * millisecond. Needs ffmpeg. Files are tiny and removed after.
 * Run: npx tsx src/services/export/__checks__/export-voiceover.check.ts
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { EditDoc } from '../../../utils/editSchema';
import { plannedSounds, quietRanges } from '../planAudio';
import { mixAudio } from '../renderAudio';

let passed = 0;
let failed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const RATE = 48000;
const TOTAL = 6 * RATE;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voiceover-check-'));
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

/** Level (dBFS of a full-scale sine) of one frequency in a window of the left channel. */
function toneDb(samples: Float32Array, from: number, to: number, freq: number): number {
  const a = Math.round(from * RATE);
  const b = Math.round(to * RATE);
  const w = (2 * Math.PI * freq) / RATE;
  let re = 0;
  let im = 0;
  for (let i = a; i < b; i++) { re += samples[i] * Math.cos(w * i); im += samples[i] * Math.sin(w * i); }
  const amp = (2 * Math.hypot(re, im)) / (b - a);
  return 20 * Math.log10(Math.max(amp, 1e-9));
}

function readWavLeft(file: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-ac', '1', '-af', 'pan=mono|c0=c0', '-f', 'f32le', '-ar', String(RATE), 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
}

function docWith(replace: boolean): EditDoc {
  return {
    v: 1, format: 'landscape', clips: [{ id: 'c', start: 0, end: 6 }], people: {}, layouts: [{ id: 'l', at: 0, kind: 'grid' }], overlays: [],
    sounds: [{ id: 'vo', src: '/api/setups/assets/vo.m4a', name: 'Voiceover', at: 2, start: 0, end: 3, volume: 1, kind: 'voice', ...(replace ? { replace: true } : {}) }],
    captions: { on: false, style: 'default' } as EditDoc['captions'], audio: { loudness: 'off' },
  };
}

async function render(replace: boolean, person: string, voice: string): Promise<Float32Array> {
  const doc = docWith(replace);
  const planned = plannedSounds(doc, 6).map((s) => ({ ...s, path: voice }));
  const out = path.join(dir, `mix_${replace}.wav`);
  await mixAudio({ voices: [{ path: person, channels: 1, gain: 1 }], sounds: planned, totalSamples: TOTAL, quiet: quietRanges(doc, 6), loudness: 'raw', format: 'wav', outPath: out }, { signal: new AbortController().signal, workDir: dir });
  return readWavLeft(out);
}

/** The first moment (s) the 1 kHz voiceover is heard, in 1 ms steps over 5 ms windows. */
function onset(samples: Float32Array): number {
  for (let t = 1.9; t < 2.2; t += 0.001) if (toneDb(samples, t, t + 0.005, 1000) > -40) return t;
  return -1;
}

async function main(): Promise<void> {
  const person = path.join(dir, 'person.pcm');
  ff(['-f', 'lavfi', '-i', `sine=frequency=300:duration=6:sample_rate=${RATE}`, '-af', 'volume=0.5', '-ac', '1', '-f', 's16le', person]);
  const voice = path.join(dir, 'vo.m4a');
  ff(['-f', 'lavfi', '-i', `sine=frequency=1000:duration=3:sample_rate=${RATE}`, '-af', 'volume=0.5', '-c:a', 'aac', '-b:a', '192k', voice]);

  const replaced = await render(true, person, voice);
  check(replaced.length >= TOTAL - 1 && replaced.length <= TOTAL + 1, 'the mix is exactly the edit long', replaced.length);
  const minDb = (s: Float32Array, a: number, b: number, f: number) => { let lo = 999; for (let t = a; t < b - 1e-9; t += 0.05) lo = Math.min(lo, toneDb(s, t, t + 0.05, f)); return lo; };
  const maxDb = (s: Float32Array, a: number, b: number, f: number) => { let hi = -999; for (let t = a; t < b - 1e-9; t += 0.05) hi = Math.max(hi, toneDb(s, t, t + 0.05, f)); return hi; };
  // lavfi sine is 1/8 of full scale (-18 dB), halved (-6) and made stereo at -3 dB: -27 dB in each channel.
  check(minDb(replaced, 0.1, 1.95, 300) > -30, 'before the voiceover the person is heard', minDb(replaced, 0.1, 1.95, 300));
  check(maxDb(replaced, 0.1, 1.95, 1000) < -60, 'before the voiceover there is no voiceover', maxDb(replaced, 0.1, 1.95, 1000));
  check(maxDb(replaced, 2.05, 4.95, 300) < -60, 'under a replacing voiceover the person is silent', maxDb(replaced, 2.05, 4.95, 300));
  check(minDb(replaced, 2.05, 4.95, 1000) > -30, 'the voiceover plays from 2 s to 5 s', minDb(replaced, 2.05, 4.95, 1000));
  check(minDb(replaced, 5.05, 5.95, 300) > -30 && maxDb(replaced, 5.05, 5.95, 1000) < -60, 'after it the person is back and the voiceover has ended', { p: minDb(replaced, 5.05, 5.95, 300), v: maxDb(replaced, 5.05, 5.95, 1000) });
  const start = onset(replaced);
  check(Math.abs(start - 2) <= 0.01, 'the voiceover starts at 2 s (within 10 ms)', start);
  check(toneDb(replaced, 2.02, 2.04, 300) < -50 && toneDb(replaced, 1.96, 1.98, 300) > -30, 'the person fades out within 20 ms of the voiceover starting', { before: toneDb(replaced, 1.96, 1.98, 300), after: toneDb(replaced, 2.02, 2.04, 300) });

  const kept = await render(false, person, voice);
  check(minDb(kept, 2.05, 4.95, 300) > -30 && minDb(kept, 2.05, 4.95, 1000) > -30, 'without replace the person and the voiceover are both heard', { p: minDb(kept, 2.05, 4.95, 300), v: minDb(kept, 2.05, 4.95, 1000) });
}

main().catch((e: unknown) => { failed++; process.stdout.write(`FAIL threw ${(e as Error).message}\n`); }).finally(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
});
