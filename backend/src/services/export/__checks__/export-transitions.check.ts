// Standalone check for transitions in the export (planTransitions.ts, planChunks.ts, renderAudio.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-transitions.check.ts
//   needs: ffmpeg
//
// Plan: a transition is one segment centred on its cut, the edit keeps its
// length, the sides read the right source moments and hold their edge frames
// where there is no footage, chunks never split one, separate tracks get it too.
// Picture: a tiny take (left half light, right half mid grey, then dark) is
// rendered through the real chunk command; frames inside each transition are
// measured against the maths the preview uses (lib/edit/transitions.ts).
// Sound: crossfades are equal power, a dip goes silent at the cut, `hold` and a
// missing side are silent, and nothing clicks.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { EditSource } from '../../editSource';
import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import { transitionAt, type TransitionKind } from '../../../utils/editTransitions';
import { chunkArgs, planChunks } from '../planChunks';
import { sliceCuts } from '../planAudio';
import { FPS, frameCuts, planSolo, planSources, planTimeline, SAMPLE_RATE, SAMPLES_PER_FRAME } from '../planTimeline';
import type { AudioJoin } from '../planTransitions';
import { slicePerson } from '../renderAudio';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;
const P = '1'.repeat(24);
const media = (trackId: string) => ({ trackId, url: '', format: 'video/mp4', duration: 60 });
const take1: Pick<EditSource, 'people' | 'recordingId' | 'title' | 'duration'> = { recordingId: '9'.repeat(24), title: 'Take', duration: 60, people: [{ id: P, name: 'Ann', video: media('v'), audio: media('a') }] };
function doc(input: Record<string, unknown>, take = 60): EditDoc {
  const r = sanitizeEditDoc({ layouts: [{ id: 'g', at: 0, kind: 'solo' }], ...input }, take);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}

function planChecks(): void {
  const clips = [{ id: 'a', start: 0, end: 5 }, { id: 'b', start: 10, end: 15 }, { id: 'c', start: 15, end: 20 }, { id: 'd', start: 30, end: 40 }];
  const none = planTimeline(doc({ clips }), planSources(take1), '720p');
  const d = doc({ clips, transitions: [{ clip: 'b', kind: 'dissolve', dur: 0.5 }, { clip: 'd', kind: 'black', dur: 1 }] });
  const plan = planTimeline(d, planSources(take1), '720p');
  check(plan.totalFrames === none.totalFrames, 'transitions keep the edit\'s length', [plan.totalFrames, none.totalFrames]);
  let at = 0;
  const touching = plan.segments.every((s) => { const ok = s.startFrame === at && s.frames > 0; at += s.frames; return ok; });
  check(touching && at === plan.totalFrames, 'segments still touch and cover the edit', plan.segments.map((s) => [s.startFrame, s.frames]));
  const tr = plan.segments.filter((s) => s.transition);
  check(tr.length === 2, 'one segment per transition', tr.length);
  const [x, y] = tr;
  check(x.startFrame === 142 && x.frames === 16 && near(x.transition?.a.srcStart ?? 0, 5 - 8 / FPS, 1e-6) && near(x.transition?.b.srcStart ?? 0, 10 - 8 / FPS, 1e-6), 'a dissolve is centred on its cut; A plays on past its end, B starts early', x);
  check(x.transition?.a.holdAfter === 0 && x.transition?.b.holdBefore === 0, 'with footage both sides, nothing holds', x.transition);
  check(y.startFrame === 435 && y.frames === 30 && y.transition?.a.frames === 15 && near(y.transition.a.srcStart, 19.5, 1e-6) && near(y.transition.b.srcStart, 30, 1e-6), 'a dip shows each clip\'s own frames, A then B', y);
  check(JSON.stringify(plan.joins) === JSON.stringify([
    { at: 150 * SAMPLES_PER_FRAME, half: 8 * SAMPLES_PER_FRAME, kind: 'mix', spareA: 12800, spareB: 12800 },
    { at: 450 * SAMPLES_PER_FRAME, half: 15 * SAMPLES_PER_FRAME, kind: 'dip', spareA: 0, spareB: 0 },
  ]), 'sound joins in samples', plan.joins);
  const edge = planTimeline(doc({ clips: [{ id: 'a', start: 50, end: 60 }, { id: 'b', start: 0, end: 10 }], transitions: [{ clip: 'b', kind: 'push', dur: 1 }] }), planSources(take1), '720p').segments.find((s) => s.transition)?.transition;
  check(edge?.a.holdAfter === 15 && edge.b.holdBefore === 15, 'at the end and start of the take the edge frames hold', edge);
  const chunks = planChunks(plan.segments, 145);
  const pieces = chunks.flatMap((c) => c.pieces.filter((p) => p.transition));
  check(pieces.length === 2 && pieces.every((p) => p.frames === 2 * (p.transition?.halfFrames ?? 0)), 'chunks never split a transition', pieces.map((p) => p.frames));
  check(chunks.reduce((s, c) => s + c.frames, 0) === plan.totalFrames && chunks.every((c) => c.frames <= 145), 'chunks still cover the edit within their size', chunks.map((c) => c.frames));
  const solo = planSolo(d, 'v', { width: 1280, height: 720 }, P, planSources(take1));
  check(solo.segments.filter((s) => s.transition).length === 2 && solo.totalFrames === plan.totalFrames, 'a person\'s own file gets the same transitions');
  check(JSON.stringify({ ...none.segments[0], frames: 142 }) === JSON.stringify(plan.segments[0]), 'away from transitions the plan is unchanged (the first clip only loses the frames the transition takes)');
}

const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 64 * 1024 * 1024 });

/** Luma at x = 16 and x = 48 of each frame, scaled to 64 px wide. */
function columns(file: string): Array<[number, number]> {
  const raw = ff(['-i', file, '-vf', 'scale=64:36:flags=area', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  const n = 64 * 36;
  return Array.from({ length: raw.length / n }, (_, f) => [raw[f * n + 18 * 64 + 16], raw[f * n + 18 * 64 + 48]] as [number, number]);
}

function renderChecks(dir: string): void {
  const take = path.join(dir, 'take.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=0x646464:s=128x72:r=30:d=2,drawbox=x=0:y=0:w=64:h=72:color=0xC8C8C8:t=fill[p];color=c=0x282828:s=128x72:r=30:d=2[q];[p][q]concat=n=2:v=1:a=0',
    '-c:v', 'libx264', '-qp', '0', '-g', '1', '-pix_fmt', 'yuv420p', take]);
  const kinds: TransitionKind[] = ['dissolve', 'push', 'wipe', 'black', 'white'];
  for (const kind of kinds) {
    const d = doc({ clips: [{ id: 'a', start: 0, end: 1 }, { id: 'b', start: 3, end: 4 }], transitions: [{ clip: 'b', kind, dur: 0.5 }] }, 4);
    const plan = planTimeline(d, planSources({ ...take1, duration: 4 }), '720p');
    const [chunk] = planChunks(plan.segments);
    const out = path.join(dir, `${kind}.mp4`);
    execFileSync('ffmpeg', chunkArgs(chunk, plan.canvas, () => take, out), { stdio: 'ignore' });
    const f = columns(out);
    fs.rmSync(out, { force: true });
    check(f.length === 60, `${kind}: the chunk holds every frame`, f.length);
    const A = f[20];
    const B = f[40];
    const k = (n: number) => f[22 + n];
    if (kind === 'dissolve') {
      const m = transitionAt(8, 4).mix;
      check(near(k(4)[0], A[0] * (1 - m) + B[0] * m, 4) && near(k(4)[1], A[1] * (1 - m) + B[1] * m, 4) && near(k(8)[0], (A[0] + B[0]) / 2, 4), 'dissolve: frame 4 of 16 is 1/4 B, frame 8 half and half', { A, B, k4: k(4), k8: k(8) });
    } else if (kind === 'push') {
      check(near(k(8)[0], A[1], 4) && near(k(8)[1], B[1], 4), 'push: halfway, A has moved half a width left (its right half shows on the left) and B fills the right', { A, B, k8: k(8) });
    } else if (kind === 'wipe') {
      check(near(k(8)[0], A[0], 4) && near(k(8)[1], B[1], 4), 'wipe: halfway, A stays put on the left and B has been revealed on the right', { A, B, k8: k(8) });
    } else {
      const c = k(8)[0];
      check(kind === 'black' ? c < 30 : c > 225, `${kind}: the cut frame is the colour`, c);
      check(near(k(4)[0], c + (A[0] - c) * 0.5, 4) && near(k(12)[1], c + (B[1] - c) * 0.5, 4), `${kind}: frame 4 is half A, frame 12 half B`, { A, B, c, k4: k(4), k12: k(12) });
    }
  }
  fs.rmSync(take, { force: true });
}

/**
 * A dissolve from a picture outside the legal range: Chrome's test camera stores its green as Y=U=V=0, which a player
 * shows as RGB (0,136,0) after clipping; the other side is a legal grey (RGB about 128). The preview mixes the two
 * pictures (TransitionLayer.tsx), so half way it shows about (64,132,64); mixing the YUV numbers instead gives R = 0.
 */
function outOfRangeChecks(dir: string): void {
  const raw = path.join(dir, 'illegal.yuv');
  const take = path.join(dir, 'illegal.mp4');
  const W = 128;
  const H = 72;
  const frame = (y: number, c: number) => Buffer.concat([Buffer.alloc(W * H, y), Buffer.alloc((W * H) / 2, c)]);
  fs.writeFileSync(raw, Buffer.concat([...Array.from({ length: 60 }, () => frame(0, 0)), ...Array.from({ length: 60 }, () => frame(126, 128))]));
  ff(['-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${W}x${H}`, '-r', '30', '-i', raw, '-c:v', 'libx264', '-qp', '0', '-g', '1', '-pix_fmt', 'yuv420p', take]);
  const d = doc({ clips: [{ id: 'a', start: 0, end: 1 }, { id: 'b', start: 3, end: 4 }], transitions: [{ clip: 'b', kind: 'dissolve', dur: 0.5 }] }, 4);
  const plan = planTimeline(d, planSources({ ...take1, duration: 4 }), '720p');
  const [chunk] = planChunks(plan.segments);
  const out = path.join(dir, 'illegal-dissolve.mp4');
  // The take is 72 lines and names no matrix: read as BT.601, as the preview (Chrome) reads it (planChunks.ts untaggedMatrix).
  execFileSync('ffmpeg', chunkArgs(chunk, plan.canvas, () => take, out, undefined, undefined, () => H), { stdio: 'ignore' });
  const rgb = ff(['-i', out, '-vf', 'select=eq(n\\,30),scale=64:36:flags=area', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const o = (18 * 64 + 32) * 3;
  const mid = [rgb[o], rgb[o + 1], rgb[o + 2]];
  check(near(mid[0], 64, 8) && near(mid[1], 132, 8) && near(mid[2], 64, 8), 'dissolve: half way between a clipped picture and grey, the export mixes the pictures as the preview does', mid);
  for (const f of [raw, take, out]) fs.rmSync(f, { force: true });
}

const samplesOf = (file: string): Int16Array => { const b = fs.readFileSync(file); return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2)); };
const rms = (a: Int16Array, from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, to - from)); };
/** Strength of one frequency in a stretch (Goertzel), as an amplitude. */
function tone(a: Int16Array, from: number, to: number, hz: number): number {
  const w = (2 * Math.PI * hz) / SAMPLE_RATE;
  let s1 = 0; let s2 = 0;
  for (let i = from; i < to; i++) { const s0 = a[i] + 2 * Math.cos(w) * s1 - s2; s2 = s1; s1 = s0; }
  return (2 * Math.sqrt(s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2)) / (to - from);
}
const biggestStep = (a: Int16Array, from: number, to: number) => { let m = 0; for (let i = Math.max(1, from); i < to; i++) m = Math.max(m, Math.abs(a[i] - a[i - 1])); return m; };

async function audioChecks(dir: string): Promise<void> {
  const wav = path.join(dir, 'tones.wav');
  ff(['-f', 'lavfi', '-i', `sine=frequency=300:sample_rate=${SAMPLE_RATE}:duration=2`, '-f', 'lavfi', '-i', `sine=frequency=500:sample_rate=${SAMPLE_RATE}:duration=2`, '-filter_complex', '[0][1]concat=n=2:v=0:a=1,volume=4', '-c:a', 'pcm_s16le', wav]);
  const ctx = { signal: new AbortController().signal, workDir: dir };
  const run = async (kind: TransitionKind, hold = false) => {
    const d = doc({ clips: [{ id: 'a', start: 0.5, end: 1.5 }, { id: 'b', start: 2.5, end: 3.5 }], transitions: [{ clip: 'b', kind, dur: 0.5, ...(hold ? { hold } : {}) }] }, 4);
    const plan = planTimeline(d, planSources({ ...take1, duration: 4 }), '720p');
    const out = path.join(dir, 'out.pcm');
    await slicePerson(wav, 1, sliceCuts(plan.cuts), plan.totalFrames * SAMPLES_PER_FRAME, out, ctx, undefined, 0, plan.joins);
    const got = samplesOf(out);
    fs.rmSync(out, { force: true });
    return { got, j: plan.joins[0] };
  };
  const steady = 4 * 32767 * 0.125 / Math.SQRT2;
  const { got, j } = await run('dissolve');
  const h = j.half;
  const levels = [-0.75, -0.25, 0.25, 0.75].map((p) => rms(got, j.at + p * h - 240, j.at + p * h + 240) / steady);
  check(levels.every((l) => l > 0.85 && l < 1.15), 'dissolve: the level holds through the crossfade (equal power)', levels);
  const mid = [tone(got, j.at - 960, j.at + 960, 300), tone(got, j.at - 960, j.at + 960, 500)];
  check(mid[0] > 0.4 * steady && mid[1] > 0.4 * steady, 'dissolve: at the cut both clips are heard', mid);
  check(tone(got, j.at - h - 2400, j.at - h, 500) < 0.02 * steady && tone(got, j.at + h, j.at + h + 2400, 300) < 0.02 * steady, 'dissolve: outside the window only one clip is heard');
  check(biggestStep(got, j.at - h - 10, j.at + h + 10) <= biggestStep(got, got.length - 20000, got.length - 1000) * 1.2, 'dissolve: no sample steps further than the tone itself does (no click)');
  const dip = await run('black');
  check(rms(dip.got, dip.j.at - 48, dip.j.at + 48) < 0.03 * steady && rms(dip.got, dip.j.at - dip.j.half - 480, dip.j.at - dip.j.half) > 0.85 * steady, 'dip: silent at the cut, full level at the window\'s edge');
  const held = await run('wipe', true);
  check(tone(held.got, held.j.at - held.j.half + 200, held.j.at - 200, 500) < 0.01 * steady && tone(held.got, held.j.at + 200, held.j.at + held.j.half - 200, 300) < 0.01 * steady, '`hold`: no cut sound is heard on either side');
  // A person only in the clip before (another source plays after): their sound fades out into its own tail, then silence.
  const cuts = frameCuts(doc({ clips: [{ id: 'a', start: 0.5, end: 1.5 }] }, 4));
  const join: AudioJoin = { at: 30 * SAMPLES_PER_FRAME, half: 8 * SAMPLES_PER_FRAME, kind: 'mix', spareA: 8 * SAMPLES_PER_FRAME, spareB: 0 };
  const out = path.join(dir, 'alone.pcm');
  await slicePerson(wav, 1, sliceCuts(cuts), 60 * SAMPLES_PER_FRAME, out, ctx, undefined, 0, [join]);
  const alone = samplesOf(out);
  fs.rmSync(out, { force: true });
  check(rms(alone, join.at + join.half - 960, join.at + join.half) < 0.2 * steady && rms(alone, join.at - join.half - 480, join.at - join.half) > 0.85 * steady && rms(alone, join.at + join.half, join.at + join.half + 4800) === 0, 'one side only: it fades out over the transition into silence', [rms(alone, join.at + join.half - 960, join.at + join.half), rms(alone, join.at + join.half, join.at + join.half + 4800)]);
  fs.rmSync(wav, { force: true });
}

async function main(): Promise<void> {
  planChecks();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-transitions-'));
  try {
    renderChecks(dir);
    outOfRangeChecks(dir);
    await audioChecks(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.stdout.write(`export-transitions: ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`check crashed: ${(err as Error).stack ?? err}\n`);
  process.exit(1);
});
