// Standalone check for Sync by sound in the editor (services/multitrack/angleSync.ts), on generated sound.
//
//   run (from backend/):  npx tsx src/services/multitrack/__checks__/angle-sync.check.ts
//
// Asserts: a camera starting 3.250 s after the reference and one starting 1.5 s before it are placed
// to within 1 ms, through the service's own decode (WAV files on disk read by ffmpeg, only the first
// ANALYZE_SEC); a file of unrelated sound is "not found" with a reason, never a wrong offset; a file
// with no sound is not found; the reference without sound is refused; more files than allowed are refused.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { arrayReader, SYNC_RATE } from '../syncMath';
import { MAX_SYNC_FILES, placeOnReference, syncAngleFiles } from '../angleSync';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`ok   ${name}\n`); } else { fail++; process.stdout.write(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const R = SYNC_RATE;
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
/** Speech-like bursts of coloured noise with pauses. */
function speech(seconds: number, seed: number): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(Math.round(seconds * R));
  let i = 0; let lp = 0;
  while (i < out.length) {
    const burst = Math.round((0.08 + r() * 0.35) * R);
    const amp = 0.05 + r() * 0.4;
    for (let n = 0; n < burst && i < out.length; n++, i++) { lp += 0.3 * ((r() * 2 - 1) - lp); out[i] = amp * lp * Math.sin((Math.PI * n) / burst); }
    i += Math.round((0.03 + r() * (r() < 0.15 ? 1.2 : 0.25)) * R);
  }
  return out;
}
/** `src` from `from` seconds, `len` long, quieter and with a little noise (another microphone). */
function take(src: Float32Array, from: number, len: number, gain = 1, seed = 3): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(Math.round(len * R));
  for (let n = 0; n < out.length; n++) { const i = Math.round(from * R) + n; out[n] = gain * (i >= 0 && i < src.length ? src[i] : 0) + 0.003 * (r() * 2 - 1); }
  return out;
}
function wav(file: string, samples: Float32Array): string {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(R, 24); h.writeUInt32LE(R * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
  return file;
}

const S = speech(200, 1);
const REF = take(S, 10, 150);
const LATE = take(S, 13.25, 120, 0.6, 5);
const EARLY = take(S, 8.5, 130, 1.3, 9);
const OTHER = take(speech(200, 77), 0, 120);

async function main(): Promise<void> {
  const pure = placeOnReference(arrayReader(REF, R), [{ id: 'late', reader: arrayReader(LATE, R) }, { id: 'none', reader: null }]);
  check(pure[0].found && Math.abs(pure[0].offsetSec - 3.25) <= 0.001, 'pure: a later camera placed to the millisecond', pure[0]);
  check(!pure[1].found && Boolean(pure[1].reason), 'pure: a file without sound is not found, with a reason', pure[1]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'angle-sync-check-'));
  try {
    const f = (name: string, s: Float32Array) => ({ id: name, input: wav(path.join(dir, `${name}.wav`), s) });
    const silent = path.join(dir, 'silent.txt');
    fs.writeFileSync(silent, 'not media');
    const answer = await syncAngleFiles(f('ref', REF), [f('late', LATE), f('early', EARLY), f('other', OTHER), { id: 'broken', input: silent }]);
    check(answer.ok, 'service: answers', answer);
    if (answer.ok) {
      const by = new Map(answer.results.map((r) => [r.id, r]));
      const late = by.get('late'); const early = by.get('early'); const other = by.get('other'); const broken = by.get('broken');
      check(Boolean(late?.found) && Math.abs((late?.offsetSec ?? 0) - 3.25) <= 0.001, 'service: +3.250 s found within 1 ms', late);
      check(Boolean(early?.found) && Math.abs((early?.offsetSec ?? 0) + 1.5) <= 0.001, 'service: -1.500 s found within 1 ms', early);
      check((late?.confidence ?? 0) >= 0.5 && Math.abs(late?.driftPpm ?? 99) < 5, 'service: confident, no drift on one clock', late);
      check(other?.found === false && Boolean(other?.reason), 'service: unrelated sound is not found, never a wrong offset', other);
      check(broken?.found === false, 'service: a file that cannot be read is not found', broken);
    }
    const noRef = await syncAngleFiles({ id: 'x', input: silent }, [f('late2', LATE)]);
    check(!noRef.ok && /reference/.test(noRef.message), 'service: a reference without sound is refused', noRef);
    const many = await syncAngleFiles(f('ref2', REF), Array.from({ length: MAX_SYNC_FILES + 1 }, (_, i) => ({ id: `m${i}`, input: silent })));
    check(!many.ok, 'service: too many files are refused');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

void main();
