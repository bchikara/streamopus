// Multicam: the stored switches (utils/editSchema.ts withAngles), the planner's tiles per angle
// (planTimeline.ts viewMarks / onCams) and a real render through the export path.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-multicam.check.ts
//   needs: ffmpeg
//
// One person with two cameras: a red file and a blue file (3 s, 30 fps). The edit keeps 0-1.5 s and
// 2-3 s of the take and switches blue at 0.5 s, red at 1.2 s, blue at 2.4 s (SOURCE time). Rendered
// through planTimeline, planChunks and renderChunks; every frame of the result is read back and must
// show the camera the switches choose for the moment that frame plays.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { docHashOf } from '../../../utils/docHash';
import { defaultEditDoc, sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { shotAt, sortedAngles } from '../../../utils/angles';
import { planChunks } from '../planChunks';
import { FPS, planTimeline, type PlanSource } from '../planTimeline';
import { joinVideo, renderChunks } from '../renderVideo';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  ok   ${name}\n`); } else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const TAKE = 3;
const ANN = 'a'.repeat(24);
const BOB = 'b'.repeat(24);
const RED = '1'.repeat(24);
const BLUE = '2'.repeat(24);
const BOBCAM = '3'.repeat(24);
const media = (trackId: string) => ({ trackId, url: '', format: 'video/mp4', duration: TAKE, width: 64, height: 36 });
const ann = { id: ANN, name: 'Ann', video: { ...media(RED), hasAudio: true }, angles: [media(BLUE)] };
const bob = { id: BOB, name: 'Bob', video: media(BOBCAM) };

function docOf(input: Record<string, unknown>): EditDoc {
  const r = sanitizeEditDoc({ clips: [{ id: 'a', start: 0, end: TAKE }], layouts: [{ at: 0, kind: 'grid' }], ...input }, TAKE);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}

function schema(): void {
  const plain = defaultEditDoc(TAKE);
  if (!plain.ok) throw new Error('no default');
  check(!('angles' in plain.doc), 'an edit without switches stores no angles key');
  const again = sanitizeEditDoc({ ...plain.doc, angles: [] }, TAKE);
  check(again.ok && docHashOf(again.doc) === docHashOf(plain.doc), 'an empty switch list hashes as an untouched edit (same docHash)');
  const d = docOf({ angles: [
    { id: 'x1', at: 0, cam: '*' }, { id: 'x2', at: 1, cam: BLUE.toUpperCase() }, { id: 'x3', at: 1, cam: RED }, { id: 'x4', at: 1.5, cam: RED },
    { id: 'x5', at: 2, cam: 'nope' }, { id: 'x6', at: 9, cam: BLUE }, { id: 'x7', at: 0.5, cam: '*' }, { at: 'x', cam: BLUE },
  ] });
  const kept = (d.angles ?? []).map((a) => `${a.at}:${a.cam === '*' ? '*' : a.cam.slice(0, 1)}`).join(' ');
  check(kept === '1:1 3:2', 'switches are tidied: a leading Everyone, repeats, bad cameras dropped; one per moment (last wins); held to the take', kept);
}

function shots(): void {
  const owners = new Map([[RED, ANN], [BLUE, ANN], [BOBCAM, BOB]]);
  const list = sortedAngles([{ id: 'a', at: 2, cam: '*' }, { id: 'b', at: 1, cam: BLUE }, { id: 'c', at: 3, cam: BOBCAM }, { id: 'd', at: 4, cam: 'f'.repeat(24) }]);
  const s0 = shotAt(list, owners, 0.5);
  const s1 = shotAt(list, owners, 1);
  const s2 = shotAt(list, owners, 2.5);
  const s3 = shotAt(list, owners, 3.5);
  const s4 = shotAt(list, owners, 4.5);
  check(!s0.solo && s0.cams.size === 0, 'before the first switch nothing changes');
  check(s1.solo === ANN && s1.cams.get(ANN) === BLUE, 'a switch shows that camera alone, from its moment');
  check(!s2.solo && s2.cams.get(ANN) === BLUE, 'Everyone goes back to the layout, keeping the camera each person last had');
  check(s3.solo === BOB && s3.cams.get(ANN) === BLUE, 'a switch to someone else keeps the first person on their camera for later layouts');
  check(!s4.solo, 'a camera not in the take (or of someone hidden) counts as Everyone');
}

function planner(): void {
  const src: PlanSource[] = [{ key: 'main', at: 0, title: '', people: [ann, bob] }];
  const two = planTimeline(docOf({}), src, '720p');
  check(two.segments.length === 1 && two.segments[0].tiles.map((t) => t.trackId).join() === `${RED},${BOBCAM}`, 'without switches: everyone on their main camera, one segment');
  const cut = planTimeline(docOf({ angles: [{ at: 1, cam: BLUE }, { at: 2, cam: '*' }] }), src, '720p');
  const desc = cut.segments.map((s) => `${s.startFrame}:${s.tiles.map((t) => `${t.trackId?.slice(0, 1)}${t.w === two.canvas.w ? 'F' : ''}`).join('+')}`).join(' ');
  check(desc === '0:1+3 30:2F 60:2+3', 'a switch is a frame-exact solo of that camera; Everyone brings the layout back with the camera kept', desc);
  const fast = planTimeline(docOf({ clips: [{ id: 'f', start: 0, end: 2, speed: 2 }, { id: 'g', start: 2, end: 3 }], angles: [{ at: 1, cam: BLUE }] }), src, '720p');
  check(fast.segments.map((s) => s.startFrame).join() === '0,15,30', 'at 2x a switch at 1 s of the take lands on frame 15', fast.segments.map((s) => s.startFrame));
  const back = planTimeline(docOf({ clips: [{ id: 'r', start: 0, end: 2, reverse: true }], angles: [{ at: 1, cam: BLUE }] }), src, '720p');
  check(back.segments.length === 2 && back.segments[0].tiles.length === 1 && back.segments[1].tiles.length === 2 && back.segments[1].startFrame === 30, 'reversed: the switch is crossed backwards, so the solo comes first and the layout after', back.segments.map((s) => [s.startFrame, s.tiles.length]));
  const hid = planTimeline(docOf({ people: { [ANN]: { hidden: true } }, angles: [{ at: 1, cam: BLUE }] }), src, '720p');
  check(hid.segments.length === 1 && hid.segments[0].tiles.every((t) => t.trackId === BOBCAM), 'a switch to a hidden person changes nothing');
}

/** Mean red and blue of each frame. */
function colours(file: string, w: number, h: number): Array<{ r: number; b: number }> {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
  const n = w * h * 3;
  const out: Array<{ r: number; b: number }> = [];
  for (let f = 0; f < raw.length / n; f++) {
    let r = 0; let b = 0;
    for (let i = f * n; i < (f + 1) * n; i += 3) { r += raw[i]; b += raw[i + 2]; }
    out.push({ r: r / (w * h), b: b / (w * h) });
  }
  return out;
}

async function render(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-multicam-'));
  const ctx = { signal: new AbortController().signal, workDir: dir };
  try {
    const files: Record<string, string> = { [RED]: path.join(dir, 'red.mp4'), [BLUE]: path.join(dir, 'blue.mp4') };
    for (const [id, colour] of [[RED, 'red'], [BLUE, 'blue']]) {
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${colour}:s=64x36:r=${FPS}:d=${TAKE}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', files[id]]);
    }
    const doc = docOf({ clips: [{ id: 'a', start: 0, end: 1.5 }, { id: 'b', start: 2, end: 3 }], angles: [{ at: 0.5, cam: BLUE }, { at: 1.2, cam: RED }, { at: 2.4, cam: BLUE }] });
    const plan = planTimeline(doc, [{ key: 'main', at: 0, title: '', people: [ann] }], '720p');
    const chunks = planChunks(plan.segments);
    const parts = await renderChunks({ name: 'v', chunks, canvas: plan.canvas, inputFor: (id) => files[id], concurrency: 1 }, ctx);
    const out = path.join(dir, 'out.mp4');
    await joinVideo(parts, null, out, ctx);
    const seen = colours(out, 32, 18).map((c) => (c.b > 150 && c.r < 80 ? 'B' : c.r > 150 && c.b < 80 ? 'R' : '?')).join('');
    // Edited frames: 0-14 red, 15-35 blue (0.5 s), 36-44 red (1.2 s); the second clip starts at 2 s on red, blue from 2.4 s (frame 45 + 12).
    const want = `${'R'.repeat(15)}${'B'.repeat(21)}${'R'.repeat(9)}${'R'.repeat(12)}${'B'.repeat(18)}`;
    check(seen.length === plan.totalFrames && plan.totalFrames === 75, 'the file holds exactly the planned 75 frames', { frames: seen.length, planned: plan.totalFrames });
    const wrong = [...want].map((c, i) => (seen[i] === c ? -1 : i)).filter((i) => i >= 0);
    check(wrong.length === 0, 'every frame shows the camera the switches choose (red/blue at frames 15, 36, 57), through the cut', { wrong, seen });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  schema();
  shots();
  planner();
  await render();
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}
void main();
