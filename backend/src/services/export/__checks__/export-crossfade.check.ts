// Proves a cut inside sound does not click, and a plain split is left alone.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-crossfade.check.ts
//   needs: ffmpeg
//
// A steady 250 Hz tone is cut so that the sound before each cut ends at the
// bottom of its wave and the sound after it starts at the top: joined as they
// are, the samples would step by the tone's full height. ../renderAudio.ts
// crossfades the join instead; this check looks at every sample around each
// join and fails when one steps further than the tone itself ever does. Two
// clips that touch in the take must come out sample for sample as the take.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { CUT_FADE_SAMPLES, sliceCuts } from '../planAudio';
import { frameCuts, SAMPLE_RATE, SAMPLES_PER_FRAME } from '../planTimeline';
import { slicePerson } from '../renderAudio';
import { sanitizeEditDoc } from '../../../utils/editSchema';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const samplesOf = (file: string): Int16Array => { const b = fs.readFileSync(file); return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2)); };
const biggestStep = (a: Int16Array, from: number, to: number) => { let m = 0; for (let i = Math.max(1, from); i < to; i++) m = Math.max(m, Math.abs(a[i] - a[i - 1])); return m; };

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-crossfade-'));
  try {
    const wav = path.join(dir, 'tone.wav');
    const raw = path.join(dir, 'tone.pcm');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=250:sample_rate=${SAMPLE_RATE}:duration=20`, '-af', 'volume=4', '-c:a', 'pcm_s16le', wav]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-f', 's16le', '-ac', '1', raw]);
    const take = samplesOf(raw);
    // 1.003 s + 2 s ends on the bottom of the wave and 5.001 s starts on the top; 8 to 9 and 9 to 10 touch.
    const r = sanitizeEditDoc({ clips: [{ start: 1.003, end: 3.003 }, { start: 5.001, end: 6.003 }, { start: 12.001, end: 13.001 }, { start: 8, end: 9 }, { start: 9, end: 10 }] }, 20);
    if (!r.ok) throw new Error(r.message);
    const cuts = frameCuts(r.doc);
    const total = cuts.reduce((s, c) => s + c.frames, 0) * SAMPLES_PER_FRAME;
    const out = path.join(dir, 'out.pcm');
    await slicePerson(wav, 1, sliceCuts(cuts), total, out, { signal: new AbortController().signal, workDir: dir });
    const got = samplesOf(out);
    const tone = biggestStep(take, 48000, 96000);
    const height = Math.max(...take.subarray(48000, 49000)) - Math.min(...take.subarray(48000, 49000));
    check(cuts.length === 4, 'the two touching clips are one run', cuts.length);
    check(got.length === total, 'the edited sound is exactly as long as the edit', [got.length, total]);
    const joins = cuts.slice(1).map((c) => c.startFrame * SAMPLES_PER_FRAME);
    const raws = joins.map((j, i) => Math.abs(take[Math.round(cuts[i + 1].srcStart * SAMPLE_RATE)] - take[Math.round(cuts[i].srcStart * SAMPLE_RATE) + cuts[i].frames * SAMPLES_PER_FRAME - 1]));
    const steps = joins.map((j) => biggestStep(got, j - 480, j + 480));
    check(raws[0] > height * 0.9 && raws[2] > height * 0.4, 'joined as they are, the first cut would step by the full height of the wave and the last by half of it', { raws, height });
    check(steps.every((s) => s <= tone * 1.5), 'no sample around a join steps further than the tone itself does', { steps, tone, wouldHaveBeen: raws });
    // Outside the 8 ms of a crossfade every sample is the take's own.
    let wrong = 0;
    for (const c of cuts) {
      const dest = c.startFrame * SAMPLES_PER_FRAME;
      const src = Math.round(c.srcStart * SAMPLE_RATE);
      for (let i = CUT_FADE_SAMPLES; i < c.frames * SAMPLES_PER_FRAME - CUT_FADE_SAMPLES; i++) if (got[dest + i] !== take[src + i]) wrong++;
    }
    check(wrong === 0, 'away from a join every sample is the take\'s, on its sample (nothing moved)', wrong);
    const split = cuts[3].startFrame * SAMPLES_PER_FRAME + SAMPLE_RATE;
    let changed = 0;
    for (let i = -2000; i < 2000; i++) if (got[split + i] !== take[9 * SAMPLE_RATE + i]) changed++;
    check(changed === 0, 'a plain split plays straight through: no fade where the clips touch', changed);
    // The level holds through a crossfade (equal power): no dip to silence at the join.
    const j = joins[0];
    let peak = 0;
    for (let i = j - CUT_FADE_SAMPLES; i < j + CUT_FADE_SAMPLES; i++) peak = Math.max(peak, Math.abs(got[i]));
    check(peak > height * 0.25, 'the sound does not drop out at the join', { peak, height });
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
