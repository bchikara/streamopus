// Every ffmpeg path that re-encodes a camera recording to H.264 keeps its colour (services/media/colourTags.ts).
//
//   run (from backend/):  npx tsx src/services/media/__checks__/colour-tags.check.ts   (needs ffmpeg)
//
// The input is what Chrome's MediaRecorder makes: a WebM of the fake camera's green (0,136,0), BT.601 limited, with
// only the matrix and range tagged. Each path (take stitch, multitrack align, backup-copy patch, steadied copy, the
// browser copy, a clip, the old chunk join) runs ffmpeg for real, and its output must carry all four tags
// (smpte170m matrix, primaries and transfer, tv range) in the H.264 header and an MP4 colr box (nclx), and read back
// as the camera's green. Linux Chrome reads a file without the primaries and transfer as BT.709 (green 0,77,0).
// An untagged input gets no tags at all (no guessing).

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { colourArgs, colourFilter, fullColour, probeColour, type VideoColour } from '../colourTags';
import { renderArgs, runFfmpeg } from '../../multitrack/alignRender';
import { buildPatchArgs } from '../../backupCopy/patchArgs';
import { makeSteadyCopy } from '../../footage/steady';
import { proxyArgs } from '../proxy';
import { probeMedia } from '../probe';
import { renderClip } from '../../clipRenderService';
import { stitchTakeSegments } from '../../takeStitchService';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  PASS ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'colour-tags-'));
const ff = (args: string[]): Buffer => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26 });

/** A Chrome-style camera WebM: green, BT.601 limited, only matrix + range tagged, with sound. */
function chromeWebm(name: string, seconds = 2): string {
  const out = path.join(work, name);
  ff(['-f', 'lavfi', '-i', `color=c=0x008800:s=320x240:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-vf', 'scale=out_color_matrix=bt601:out_range=tv,format=yuv420p', '-c:v', 'libvpx', '-b:v', '400k', '-deadline', 'realtime', '-cpu-used', '8',
    '-colorspace', 'smpte170m', '-color_range', 'tv', '-c:a', 'libopus', out]);
  return out;
}

function tagsOf(file: string): Record<string, string> {
  const s = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_space,color_range,color_primaries,color_transfer', '-of', 'json', file]).toString()) as { streams: Array<Record<string, string>> };
  return s.streams[0] ?? {};
}
/** The middle pixel as ffmpeg reads the file by its own tags (the export's way). */
const middle = (file: string): number[] => [...ff(['-ss', '0.5', '-i', file, '-frames:v', '1', '-vf', 'crop=2:2:(iw-2)/2:(ih-2)/2,scale=out_range=pc,format=rgb24', '-f', 'rawvideo', '-'])].slice(0, 3);
const hasColr = (file: string): boolean => fs.readFileSync(file).includes(Buffer.from('nclx'));

function expectTagged(name: string, file: string): void {
  const t = tagsOf(file);
  check(t.color_space === 'smpte170m' && t.color_primaries === 'smpte170m' && t.color_transfer === 'smpte170m' && t.color_range === 'tv', `${name}: all four tags`, t);
  check(hasColr(file), `${name}: MP4 colr box`);
  const px = middle(file);
  check(px[0] <= 4 && Math.abs(px[1] - 136) <= 4 && px[2] <= 4, `${name}: reads as the camera's green (0,136,0)`, px);
}

async function main(): Promise<void> {
  const cam = chromeWebm('cam.webm');
  const colour = await probeColour(cam);
  check(colour?.space === 'smpte170m' && colour.range === 'tv' && !colour.primaries, 'probeColour reads what the WebM names (matrix and range only)', colour);
  check(JSON.stringify(fullColour(colour)) === JSON.stringify({ space: 'smpte170m', range: 'tv', primaries: 'smpte170m', transfer: 'smpte170m' }), 'fullColour fills primaries and transfer from the matrix', fullColour(colour));
  const plain = path.join(work, 'plain.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=0x008800:s=320x240:r=30:d=1,format=yuv420p', '-c:v', 'libx264', plain]);
  const none = await probeColour(plain);
  check(colourFilter(none) === null && colourArgs(none).length === 0, 'an untagged source gets no tags (no guessing)', none);

  const paths: Array<[string, () => Promise<string>]> = [
    ['take stitch (re-encode)', async () => (await stitchTakeSegments([cam, chromeWebm('cam2.webm')], [0, 2100])).outputPath],
    ['multitrack align', async () => {
      const r = renderArgs(cam, path.join(work, 'aligned'), { picture: true, hasAudio: true, sampleRate: 48000, audioCodec: 'opus', padSec: 0.5, k: 1, colour: colour as VideoColour });
      await runFfmpeg(r.args);
      return r.args[r.args.length - 1];
    }],
    ['backup-copy patch', async () => {
      const out = path.join(work, 'patched.mp4');
      ff(buildPatchArgs([{ src: 'local', fromSec: 0, toSec: 1.5 }, { src: 'blank', durationSec: 0.5 }], {
        localPath: cam, backupPaths: [], has: { local: { video: true, audio: true }, backup: [] }, frame: { width: 320, height: 240, fps: 30 }, colour,
      }, out).slice(4));
      return out;
    }],
    ['steadied copy', async () => makeSteadyCopy({ input: cam, strength: 'light', fps: 30, durationSec: 2, outDir: fs.mkdtempSync(path.join(work, 'steady-')), signal: new AbortController().signal })],
    ['browser copy (proxy)', async () => {
      const r = await probeMedia(cam);
      if (!r.ok) throw new Error('probe');
      const out = path.join(work, 'proxy.mp4');
      ff(proxyArgs(cam, out, r.probe).filter((a, i, all) => !(a === '-progress' || all[i - 1] === '-progress')).slice(3));
      return out;
    }],
    ['clip (9:16)', async () => (await renderClip({ sourcePath: cam, startSec: 0.2, endSec: 1.6, aspect: '9:16' })).outputPath],
  ];
  for (const [name, run] of paths) {
    try {
      const out = await run();
      expectTagged(name, out);
      if (!out.startsWith(work)) fs.rmSync(out, { force: true });
    } catch (e) { check(false, `${name}: ran`, (e as Error).message.slice(0, 300)); }
  }
}

main()
  .catch((e) => { fail++; process.stdout.write(`  FAIL crashed: ${(e as Error).stack}\n`); })
  .finally(() => {
    fs.rmSync(work, { recursive: true, force: true });
    process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  });
