// Standalone check for the waveform arithmetic (utils/peaks.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/peaks.check.ts
//
// Asserts what the editor's timeline relies on: one peak per 10 ms whatever
// size the sound arrives in (odd-sized chunks included), values 0..1, a last
// short window kept, lower rates made by taking the loudest, and only the
// four allowed rates accepted.

import { BASE_PER, PEAK_SAMPLE_RATE, PeakCollector, parsePer, peaksAt } from '../peaks';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

/** 2.505 s of sound: silence, then half scale, then full scale negative, then a short tail. */
const total = Math.round(PEAK_SAMPLE_RATE * 2.505);
const raw = Buffer.alloc(total * 2);
for (let i = 0; i < total; i++) {
  const t = i / PEAK_SAMPLE_RATE;
  raw.writeInt16LE(t < 1 ? 0 : t < 2 ? (i % 2 ? 16384 : -16384) : -32768, i * 2);
}
function collect(sizes: number[]) {
  const c = new PeakCollector();
  for (let at = 0, n = 0; at < raw.length; n++) { const size = sizes[n % sizes.length]; c.push(raw.subarray(at, at + size)); at += size; }
  return c.finish();
}
const whole = collect([raw.length]);
check(whole.samples === total && whole.duration === 2.505, 'counts every sample', whole.samples);
check(whole.bytes.length === Math.ceil(2.505 * BASE_PER), 'one peak per 10 ms, last short window kept', whole.bytes.length);
check(whole.bytes[0] === 0 && whole.bytes[99] === 0, 'silence is 0');
check(whole.bytes[100] === 128 && whole.bytes[199] === 128, 'half scale is half', whole.bytes[100]);
check(whole.bytes[200] === 255 && whole.bytes[250] === 255, 'full scale (negative) is 255', whole.bytes[200]);
for (const sizes of [[1], [3], [7, 1, 64], [4096], [65535, 2]]) {
  check(collect(sizes).bytes.equals(whole.bytes), `same peaks in chunks of ${sizes.join('/')}`);
}
check(new PeakCollector().finish().bytes.length === 0, 'no sound, no peaks');

// Enough sound to outgrow the first buffer (64 KB of peaks is about 11 minutes).
const long = new PeakCollector();
const second = Buffer.alloc(PEAK_SAMPLE_RATE * 2, 1);
for (let s = 0; s < 700; s++) long.push(second);
check(long.finish().bytes.length === 700 * BASE_PER, 'grows for long sound');

const at100 = peaksAt(whole.bytes, 100);
const at10 = peaksAt(whole.bytes, 10);
check(at100.length === 251 && at100[150] === 0.502 && at100[220] === 1, 'full rate as 0..1', [at100.length, at100[150]]);
check(peaksAt(whole.bytes, 50).length === 126 && peaksAt(whole.bytes, 20).length === 51 && at10.length === 26, 'lower rates have fewer peaks');
check(at10[9] === 0 && at10[10] === 0.502 && at10[20] === 1 && at10[25] === 1, 'a lower rate keeps the loudest', at10);
check(peaksAt(Uint8Array.from([0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 3]), 10).join() === '1,0.012', 'a single loud peak survives thinning');
check([...at100, ...at10].every((v) => v >= 0 && v <= 1), 'all values 0..1');
check(peaksAt(new Uint8Array(0), 20).length === 0, 'empty stays empty');

check(parsePer(undefined) === 20 && parsePer('10') === 10 && parsePer('100') === 100 && parsePer('50') === 50, 'allowed rates');
check([parsePer('33'), parsePer('0'), parsePer('1e2'), parsePer(' 20'), parsePer(['20']), parsePer({ $gt: 1 }), parsePer(20), parsePer('')].every((v) => v === null), 'anything else refused');

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
