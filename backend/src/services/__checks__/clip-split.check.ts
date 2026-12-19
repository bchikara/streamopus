/**
 * The two-speaker split screen: who gets a half (both must really talk, the
 * first to speak on top), when it applies (9:16, Follow on, no auto-zoom,
 * music or Auto-frame, both cameras known), the speaker bar's timing, and a
 * real ffmpeg cut from three made-up files (composite for sound, one camera
 * per person): 1080x1920, the asked length, top half from the first camera,
 * bottom from the second.
 *
 *   run: npx tsx src/services/__checks__/clip-split.check.ts   (needs ffmpeg)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { enableOf, splitPair, stretchesOf, splitGraph } from '../../utils/splitScreen';
import { renderSplit, splitFor, splitArgs } from '../clipSplitRender';
import type { Talk } from '../../utils/clipFollow';

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try { await fn(); passed++; } catch (e) { process.stderr.write(`FAIL ${name}\n`); throw e; }
}

const talks: Talk[] = [
  { person: 'ann', start: 10, end: 14 }, { person: 'bob', start: 14.2, end: 20 }, { person: 'ann', start: 20.3, end: 24 },
  { person: 'cy', start: 24, end: 24.5 }, { person: 'bob', start: 40, end: 60 },
];
const cut = { startSec: 10, endSec: 25, follow: true, autoFrame: false, extras: {} };
const cams = { ann: 'trackA', bob: 'trackB', cy: 'trackC' };

function clip(file: string, colour: string, withSound: boolean): void {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour}:s=640x360:r=25:d=6`];
  if (withSound) args.push('-f', 'lavfi', '-i', 'sine=frequency=440:duration=6');
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...(withSound ? ['-c:a', 'aac', '-shortest'] : []), file);
  execFileSync('ffmpeg', args);
}

function pixel(file: string, atSec: number, x: number, y: number): number[] {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(atSec), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [...raw.subarray(0, 3)];
}

async function main(): Promise<void> {
  await check('pair: both talk, first speaker on top; one voice is no split', () => {
    assert.deepEqual(splitPair(talks, 10, 25), { top: 'ann', bottom: 'bob' });
    assert.equal(splitPair(talks, 40, 60), null);
    assert.equal(splitPair([], 0, 10), null);
    // A third person with a few words does not take a half.
    assert.deepEqual(splitPair([...talks, { person: 'cy', start: 15, end: 15.5 }], 10, 25), { top: 'ann', bottom: 'bob' });
  });

  await check('when: 9:16 with Follow on and nothing that needs one picture', () => {
    assert.ok(splitFor('9:16', cut, talks, cams));
    assert.equal(splitFor('1:1', cut, talks, cams), null);
    assert.equal(splitFor('9:16', { ...cut, follow: false }, talks, cams), null);
    assert.equal(splitFor('9:16', { ...cut, autoFrame: true }, talks, cams), null);
    assert.equal(splitFor('9:16', { ...cut, extras: { music: { id: 'x' } } }, talks, cams), null);
    assert.equal(splitFor('9:16', cut, talks, { ann: 'trackA' }), null);
  });

  await check('bar: clip seconds, merged, as one enable expression', () => {
    assert.deepEqual(stretchesOf(talks, 'ann', 10, 25), [[0, 4], [10.3, 14]]);
    assert.equal(enableOf([[0, 4]]), 'between(t\\,0\\,4)');
    const g = splitGraph(1080, 1920, { top: [[0, 4]], bottom: [] }, ['ass=c.ass']);
    assert.match(g.graph, /vstack=inputs=2/);
    assert.match(g.graph, /ass=c\.ass\[vout\]$/);
    const a = splitArgs({ programPath: 'p.mp4', topPath: 't.mp4', bottomPath: 'b.mp4', src: { pair: { top: 'ann', bottom: 'bob' }, talks, cameras: cams }, startSec: 10, endSec: 25, aspect: '9:16', assPaths: [] }, 'o.mp4');
    assert.deepEqual(a.args.slice(a.args.indexOf('-map'), a.args.indexOf('-map') + 4), ['-map', '[vout]', '-map', '0:a?']);
  });

  await check('render: a real split cut', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-split-'));
    try {
      const [program, top, bottom] = ['p.mp4', 't.mp4', 'b.mp4'].map((f) => path.join(dir, f));
      clip(program, 'gray', true);
      clip(top, 'red', false);
      clip(bottom, 'blue', false);
      const shortTalks: Talk[] = [{ person: 'ann', start: 0, end: 2 }, { person: 'bob', start: 2, end: 4 }];
      const out = await renderSplit({ programPath: program, topPath: top, bottomPath: bottom, src: { pair: { top: 'ann', bottom: 'bob' }, talks: shortTalks, cameras: cams }, startSec: 0.5, endSec: 4.5, aspect: '9:16', assPaths: [] });
      assert.equal(out.width, 1080);
      assert.equal(out.height, 1920);
      assert.ok(Math.abs(out.durationSec - 4) < 0.01);
      const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out.outputPath]).toString().trim();
      assert.equal(probe, '1080,1920');
      const [r1, , b1] = pixel(out.outputPath, 1, 540, 400);
      const [r2, , b2] = pixel(out.outputPath, 1, 540, 1500);
      assert.ok(r1 > 150 && b1 < 100, `top is the first camera (red): ${r1},${b1}`);
      assert.ok(b2 > 150 && r2 < 100, `bottom is the second camera (blue): ${r2},${b2}`);
      const audio = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', out.outputPath]).toString().trim();
      assert.equal(audio, 'aac');
      fs.unlinkSync(out.outputPath);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  process.stdout.write(`${passed} passed\n`);
  // Importing the models opens the shared Redis client; nothing else is waited for.
  process.exit(0);
}

main().catch((e: unknown) => { process.stderr.write(`${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
