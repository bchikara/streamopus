// Steady picture and Keep in frame: how they are stored (../../../utils/pictureSchema.ts via editSchema), the
// keyframe maths (../../../utils/keepInFrame.ts, equal to frontend/lib/edit/keepInFrame.ts), how the export plans
// and draws them (../planTimeline.ts, ../planChunks.ts, ../pictureFilter.ts, ../steadyInputs.ts), and, with ffmpeg,
// real footage: a shaken clip steadied (residual movement measured before and after) and a wide clip with a
// moving subject followed into a 9:16 tile (where the subject lands in the exported frames).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-steady-reframe.check.ts
//
// The subject part needs python3 with numpy and OpenCV (env SUBJECT_PYTHON); without it that part is skipped and says so.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { env } from '../../../config/env';
import { docHashOf } from '../../../utils/docHash';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import * as back from '../../../utils/keepInFrame';
import { placement, viewAt, type Picture } from '../../../utils/picture';
import { followExpr, pictureFilters, type PictureTile } from '../pictureFilter';
import { planTimeline, planSources } from '../planTimeline';
import { chunkArgs, planChunks } from '../planChunks';
import { detectFilter, makeSteadyCopy, smoothingFrames, transformFilter } from '../../footage/steady';
import { findSubject, lookSize, sampleOf } from '../../footage/subject';

type Twin = typeof back;
const FRONTEND = '../../../../../frontend/lib/edit/keepInFrame';
const FRONTEND_PICTURE = '../../../../../frontend/lib/edit/picture';
const P1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const REC2 = 'cccccccccccccccccccccccc';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const say = (line: string) => process.stdout.write(`  ${line}\n`);
function doc(input: Record<string, unknown>, duration = 100): EditDoc {
  const r = sanitizeEditDoc({ clips: [{ id: 'c1', start: 0, end: duration }], layouts: [{ id: 'l1', at: 0, kind: 'solo' }], ...input }, duration, new Map([[REC2, 10]]), 'dddddddddddddddddddddddd');
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}

/** Samples of one face at x(t), with a little detector jitter. */
function faceTrack(x: (t: number) => number, seconds: number, jitter = 0.004): back.SubjectSample[] {
  const out: back.SubjectSample[] = [];
  for (let i = 0; i <= seconds * 3; i++) { const t = i / 3; out.push({ t, faces: [[x(t) + jitter * Math.sin(i * 2.3), 0.4, 0.1, 0.2]] }); }
  return out;
}

function schema(): void {
  const base = doc({ people: { [P1]: {} } });
  const same = doc({ people: { [P1]: { camera: { steady: 'shaky', follow: { mode: 'calm', keys: [] } } } } });
  check(docHashOf(same) === docHashOf(base), 'unknown steadiness and an empty follow are dropped: same docHash as untouched', same.people);
  const d = doc({ people: { [P1]: { camera: { steady: 'strong', follow: { mode: 'active', keys: [[0, 0.2, 0.5], [2, 1.7, -1], [1, 0.4, 0.4], [3, 'x', 0.1], [4.12345, 0.61234, 0.5]] } } } } });
  const cam = d.people[P1].camera as Picture;
  check(cam.steady === 'strong', 'steady kept', cam);
  check(JSON.stringify(cam.follow) === JSON.stringify({ mode: 'active', keys: [[0, 0.2, 0.5], [2, 1, 0], [4.123, 0.612, 0.5]] }), 'follow keys clamped, rounded, out-of-order and broken ones dropped', cam.follow);
  const bySource = doc({ people: { [P1]: { bySource: { [REC2]: { camera: { steady: 'light' } } } } } });
  check(bySource.people[P1].bySource?.[REC2]?.camera?.steady === 'light', 'per added source too');
}

async function twins(): Promise<void> {
  const read = (f: string) => { const s = fs.readFileSync(f, 'utf8'); return s.slice(s.indexOf(' * The server finds')); };
  const root = path.resolve(__dirname, '../../../../..');
  check(read(path.join(root, 'frontend/lib/edit/keepInFrame.ts')) === read(path.join(root, 'backend/src/utils/keepInFrame.ts')), 'keepInFrame.ts: the code is the same in the editor and the export');
  const front = (await import(FRONTEND)) as Twin;
  const samples = faceTrack((t) => (t < 3 ? 0.3 : t < 5 ? 0.3 + (t - 3) * 0.2 : 0.7), 9);
  for (const mode of back.FOLLOW_MODES) {
    const a = back.followKeys(samples, mode);
    check(JSON.stringify(a) === JSON.stringify(front.followKeys(samples, mode)), `followKeys equal (${mode})`);
  }
  const pics: Picture[] = [
    { follow: { mode: 'calm', keys: back.followKeys(samples, 'calm') } },
    { rotate: 90, flipH: true, crop: { t: 0.1, r: 0.05, b: 0, l: 0.2 }, zoom: 1.4, follow: { mode: 'active', keys: back.followKeys(samples, 'active') } },
  ];
  const frontPic = (await import(FRONTEND_PICTURE)) as { viewAt: typeof viewAt };
  let same = true;
  for (const p of pics) for (let t = 0; t < 10; t += 0.05) same = same && JSON.stringify(viewAt(p, [], P1, t + 7, t)) === JSON.stringify(frontPic.viewAt(p, [], P1, t + 7, t));
  check(same, 'viewAt with Keep in frame equal in both copies (keys in file seconds, source 7 s along the axis)');
}

function smoothing(): void {
  const still = back.followKeys(faceTrack(() => 0.42, 20, 0.01), 'calm');
  check(still.length === 1, 'a person who only fidgets: one keyframe, the frame never moves', still);
  const outlier = faceTrack(() => 0.42, 10);
  outlier[12] = { t: outlier[12].t, faces: [[0.95, 0.4, 0.1, 0.2]] };
  check(back.followKeys(outlier, 'calm').length === 1, 'one wrong detection does not move the frame');
  const walk = faceTrack((t) => (t < 3 ? 0.25 : t < 6 ? 0.25 + ((t - 3) / 3) * 0.5 : 0.75), 12);
  for (const mode of back.FOLLOW_MODES) {
    const keys = back.followKeys(walk, mode);
    const xs = Array.from({ length: 361 }, (_, i) => (back.keysAt(keys, i / 30) as { fx: number }).fx);
    const steps = xs.slice(1).map((x, i) => x - xs[i]);
    const lag = Math.max(...Array.from({ length: 361 }, (_, i) => { const t = i / 30; const x = t < 3 ? 0.25 : t < 6 ? 0.25 + ((t - 3) / 3) * 0.5 : 0.75; return Math.abs(xs[i] - x); }));
    check(steps.every((s) => s >= -1e-9), `${mode}: a walk one way never makes the frame go back`, steps.filter((s) => s < 0).length);
    check(Math.abs(xs[360] - 0.75) < 0.03, `${mode}: ends on the person`, xs[360]);
    check(Math.max(...steps) * 30 <= back.MODE_RULES[mode].speed * 1.6, `${mode}: never faster than its glide speed`, Math.max(...steps) * 30);
    say(`${mode}: ${keys.length} keyframes for a 12 s walk; farthest the frame centre is from the person: ${(lag * 100).toFixed(1)}% of the picture width (frame shows ${(back.DEFAULT_WINDOW * 100).toFixed(0)}%)`);
    check(lag < back.DEFAULT_WINDOW / 2, `${mode}: the person never leaves the frame`, lag);
  }
  const pair = [{ t: 0, faces: [[0.4, 0.4, 0.08, 0.15], [0.55, 0.42, 0.06, 0.12]] }, { t: 0.33, faces: [[0.4, 0.4, 0.08, 0.15], [0.55, 0.42, 0.06, 0.12]] }] as back.SubjectSample[];
  check(Math.abs(back.followKeys(pair, 'calm')[0][1] - 0.47) < 0.01, 'two people who fit: framed together', back.followKeys(pair, 'calm'));
  const apart = pair.map((s) => ({ ...s, faces: [[0.15, 0.4, 0.08, 0.15], [0.85, 0.42, 0.06, 0.12]] })) as back.SubjectSample[];
  check(back.followKeys(apart, 'calm')[0][1] === 0.15, 'two people too far apart: the main (largest) one', back.followKeys(apart, 'calm'));
  const moving = [0, 1, 2, 3].map((i) => ({ t: i / 3, faces: [], motion: [0.7, 0.3] })) as back.SubjectSample[];
  check(back.followKeys(moving, 'calm')[0][1] === 0.7, 'no face anywhere: what moves is followed');
  check(back.followKeys([{ t: 0, faces: [] }], 'calm').length === 0, 'nobody at all: no keyframes');
  check(JSON.stringify(back.toFocus({ rotate: 90 }, 0.2, 0.3)) === JSON.stringify([0.7, 0.2]), 'turned 90: x comes from the recorded height');
  check(JSON.stringify(back.toFocus({ crop: { t: 0, r: 0.25, b: 0, l: 0.25 } }, 0.5, 0.5)) === JSON.stringify([0.5, 0.5]) && back.toFocus({ crop: { t: 0, r: 0, b: 0, l: 0.5 } }, 0.25, 0.5)[0] === 0, 'crop: inside the crop, clamped at its edge');
  const punch = viewAt({ follow: { mode: 'calm', keys: [[0, 0.2, 0.5]] } }, [{ id: 'z', start: 1, end: 5, scale: 1.5, fx: 0.8 }], P1, 3);
  check(punch.fx === 0.8, 'a punch-in with its own focus wins over Keep in frame', punch);
}

function planner(): void {
  const keys: back.FollowKey[] = [[0, 0.3, 0.5], [2, 0.3, 0.5], [3, 0.7, 0.5]];
  const source = { people: [{ id: P1, name: 'A', video: { trackId: 't1', url: '', format: 'mp4', duration: 100 } }] };
  const d = doc({ format: 'portrait', people: { [P1]: { camera: { steady: 'light', follow: { mode: 'calm', keys } } } } });
  const plan = planTimeline(d, source, '720p');
  const tile = plan.segments[0].tiles[0];
  check(tile.picture?.steady === 'light' && tile.picture?.follow?.keys.length === 3, 'tiles carry steadiness and keyframes', tile.picture);
  const args = chunkArgs(planChunks(plan.segments)[0], plan.canvas, () => 'in.mp4', 'out.mp4');
  const graph = args[args.indexOf('-filter_complex') + 1];
  check(/st\(1,clip\(\(\(0\+t\)-2\)\/1,0,1\)\)/.test(graph), 'the export graph glides between the keyframes, on the piece clock', graph.slice(0, 400));
  check(followExpr(keys, 1, 10, 30) === '0.7' && followExpr(keys, 1, 0.5, 30) === '0.3', 'a piece where the frame holds still gets a plain number');
  // An added source 100000 s along the source axis: the keyframes are in its file's own seconds.
  const added = planSources({ people: source.people, duration: 10 }, [{ recordingId: REC2, title: 'B', people: [{ id: P1, name: 'A', video: { trackId: 't2', url: '', format: 'mp4', duration: 10 } }], at: 100000 }]);
  const d2 = doc({ format: 'portrait', sources: [{ id: REC2, at: 100000, dur: 10 }], clips: [{ id: 'c1', start: 100001, end: 100004 }], people: { [P1]: { bySource: { [REC2]: { camera: { follow: { mode: 'calm', keys } } } } } } }, 10);
  const p2 = planTimeline(d2, added, '720p');
  const a2 = chunkArgs(planChunks(p2.segments)[0], p2.canvas, () => 'in.mp4', 'out.mp4');
  const g2 = a2[a2.indexOf('-filter_complex') + 1];
  check(/\(1\+t\)/.test(g2), 'added source: the keyframes are read at the file time (1 s in), not the axis time', g2.slice(0, 400));
  check(detectFilter('light', '/w/m.trf').includes('shakiness=5') && transformFilter('strong', '/w/m.trf', 30).includes('smoothing=45') && smoothingFrames('light', 60) === 30, 'steady filters: strength sets shakiness and the smoothing window in seconds');
  check(JSON.stringify(lookSize(1920, 1080)) === '{"w":480,"h":270}' && JSON.stringify(lookSize(1080, 1920)) === '{"w":270,"h":480}', 'subject frames keep the picture shape');
  check(JSON.stringify(sampleOf('{"t":1.5,"f":[[0.1,0.2,0.3,0.4],[1,2]],"m":null}')) === '[1.5,[[0.1,0.2,0.3,0.4]],null]' && sampleOf('nope') === null, 'detector lines parsed, broken ones dropped');
}

/* ---------------------------------------------------------------- ffmpeg */

const W = 640;
const H = 360;

function ffmpeg(args: string[], input?: Buffer): Buffer {
  const r = spawnSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(String(r.stderr));
  return r.stdout;
}

/** The export's window following keyframes, frame by frame, against the maths (grey follows x). */
function followOnFfmpeg(): void {
  const pic = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) pic.fill(Math.round(((i % W) / (W - 1)) * 255), i * 3, i * 3 + 3);
  const frames = 60;
  const picture: Picture = { follow: { mode: 'calm', keys: [[0, 0.2, 0.5], [0.5, 0.2, 0.5], [1.5, 0.8, 0.5]] } };
  const tile: PictureTile = { kind: 'camera', w: 90, h: 160, picture };
  // The piece starts 3 s into the source axis, whose source starts at 2.8: 0.2 s into the file.
  const filters = pictureFilters(tile, 'in', 'o', 3, frames, 'q', 1, 30, 2.8).join(';');
  const out = ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', '30', '-i', 'pipe:0', '-filter_complex', `[0:v]setpts=PTS-STARTPTS[in];${filters}`, '-map', '[o]', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], Buffer.concat(Array.from({ length: frames }, () => pic)));
  let worst = 0;
  for (let n = 0; n < frames; n++) {
    const v = viewAt(picture, [], P1, 3 + n / 30, 0.2 + n / 30);
    const place = placement(picture, { w: W, h: H }, { w: 90, h: 160 }, 'cover', v.zoom, v);
    const seen = (out[n * 90 * 160 + 45 + 80 * 90] / 255) * (W - 1);
    worst = Math.max(worst, Math.abs(seen - (place.crop.x + 45 / place.scale)) * place.scale);
  }
  check(worst <= 2, 'Keep in frame on ffmpeg: every frame within 2 output px of the preview maths', worst);
  say(`follow window on ffmpeg: worst ${worst.toFixed(2)} output px over ${frames} frames`);
}

/** Bright-spot centre per frame (grey frames, w x h): the subject or the marker. */
function spots(raw: Buffer, w: number, h: number, over = 220): Array<[number, number] | null> {
  const out: Array<[number, number] | null> = [];
  for (let o = 0; o + w * h <= raw.length; o += w * h) {
    let sx = 0; let sy = 0; let n = 0;
    for (let i = 0; i < w * h; i++) if (raw[o + i] > over) { sx += i % w; sy += Math.floor(i / w); n++; }
    out.push(n ? [sx / n, sy / n] : null);
  }
  return out;
}
const meanStep = (pts: Array<[number, number] | null>) => {
  const d: number[] = [];
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1]; const b = pts[i]; if (a && b) d.push(Math.hypot(b[0] - a[0], b[1] - a[1])); }
  return d.reduce((s, x) => s + x, 0) / Math.max(1, d.length);
};

/** A shaken clip (a still textured scene with a white marker) steadied: how much the marker still moves. */
async function steadyOnFfmpeg(dir: string): Promise<void> {
  const shaky = path.join(dir, 'shaky.mp4');
  ffmpeg(['-y', '-f', 'lavfi', '-i', "nullsrc=s=400x300:r=30,geq=lum='40+120*random(1)':cb=128:cr=128,boxblur=2,drawbox=x=180:y=130:w=40:h=40:c=white:t=fill,trim=end_frame=1,loop=loop=89:size=1:start=0,setpts=N/30/TB",
    '-vf', "crop=320:240:x='40+24*(random(1)-0.5)+12*sin(n*0.7)':y='30+18*(random(2)-0.5)',format=yuv420p", '-c:v', 'libx264', '-crf', '16', '-preset', 'veryfast', shaky]);
  const control = new AbortController();
  const out = await makeSteadyCopy({ input: shaky, strength: 'light', fps: 30, durationSec: 3, outDir: dir, signal: control.signal });
  const gray = (f: string) => ffmpeg(['-i', f, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
  const before = spots(gray(shaky), 320, 240);
  const after = spots(gray(out), 320, 240);
  const a = meanStep(before);
  const b = meanStep(after);
  check(after.length === before.length, 'steadied copy keeps every frame', { before: before.length, after: after.length });
  check(b < a * 0.3, 'steadied: the marker moves less than a third as much from frame to frame', { before: a, after: b });
  say(`steady light: marker moves ${a.toFixed(2)} px a frame before, ${b.toFixed(2)} px after (${Math.round((1 - b / a) * 100)}% less)`);
}

/** A wide clip with a bright subject that crosses the room, followed into a 9:16 tile by the export's filters. */
async function reframeOnFfmpeg(dir: string): Promise<void> {
  const py = spawnSync(env.SUBJECT_PYTHON, ['-c', 'import cv2, numpy'], { encoding: 'utf8' });
  if (py.status !== 0) { say('SKIPPED subject finding: python3 with OpenCV is not installed here'); return; }
  const wide = path.join(dir, 'wide.mp4');
  ffmpeg(['-y', '-f', 'lavfi', '-i', "nullsrc=s=640x360:r=30:d=8,geq=lum='60+30*sin(X/11)*cos(Y/13)':cb=128:cr=128", '-f', 'lavfi', '-i', 'color=c=white:s=60x110:r=30:d=8',
    '-filter_complex', "[0][1]overlay=x='if(lt(t,2),80,if(lt(t,5),80+(t-2)/3*420,500))':y=120,format=yuv420p", '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', wide]);
  const control = new AbortController();
  const stored = await findSubject({ input: wide, width: 640, height: 360, durationSec: 8, signal: control.signal });
  const samples = stored.map(([t, faces, m]) => ({ t, faces, ...(m ? { motion: m } : {}) }));
  check(samples.length >= 23, 'subject samples three times a second', samples.length);
  const frames = 240;
  const decoded = ffmpeg(['-i', wide, '-vf', 'fps=30', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  for (const mode of back.FOLLOW_MODES) {
    const picture: Picture = { follow: { mode, keys: back.followKeys(samples, mode) } };
    const filters = pictureFilters({ kind: 'camera', w: 90, h: 160, picture }, 'in', 'o', 0, frames, 'q').join(';');
    const out = ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '640x360', '-r', '30', '-i', 'pipe:0', '-filter_complex', `[0:v]setpts=PTS-STARTPTS[in];${filters}`, '-map', '[o]', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], decoded);
    const pts = spots(out, 90, 160, 200);
    const inBand = pts.filter((p) => p && p[0] >= 0.2 * 90 && p[0] <= 0.8 * 90).length;
    check(pts.every((p) => p !== null), `${mode}: the subject is in the 9:16 frame in every frame`);
    check(inBand / frames >= (mode === 'calm' ? 0.9 : 0.95), `${mode}: the subject stays in the middle 60% of the 9:16 frame (calm lets them drift before it glides)`, { inBand, frames });
    say(`reframe ${mode}: subject in the middle 60% of the frame in ${inBand} of ${frames} frames, ${picture.follow?.keys.length} keyframes`);
  }
  const centre = ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '640x360', '-r', '30', '-i', 'pipe:0', '-filter_complex', `[0:v]setpts=PTS-STARTPTS[in];${pictureFilters({ kind: 'camera', w: 90, h: 160, picture: {} }, 'in', 'o', 0, frames, 'q').join(';')}`, '-map', '[o]', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], decoded);
  const seen = spots(centre, 90, 160, 200).filter((p) => p && p[0] >= 0.2 * 90 && p[0] <= 0.8 * 90).length;
  say(`fixed centre crop, for comparison: subject in the middle 60% in ${seen} of ${frames} frames`);
}

async function main(): Promise<void> {
  schema();
  await twins();
  smoothing();
  planner();
  followOnFfmpeg();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-steady-check-'));
  try {
    await steadyOnFfmpeg(dir);
    await reframeOnFfmpeg(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}
void main();
