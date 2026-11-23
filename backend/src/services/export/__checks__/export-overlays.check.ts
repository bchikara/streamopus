// Standalone check for the overlay half of the export planner (../planOverlays.ts) and the chunk graph that lays it over the people.
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-overlays.check.ts
//
// Asserts what the overlay export relies on: an overlay is on exactly the
// frames whose SOURCE time is inside its span (cut through, hidden by a cut,
// split by a reordered clip), its clock counts kept pieces only and agrees
// with the editor's own rule (frontend/lib/edit/overlays.ts overlayClock) on
// every frame of a two-hour edit, a static overlay is one stretch however long
// it is shown, timed widgets change state where the preview does, a video's
// sound is placed with the preview's loop and hold rules, the painted area
// holds a rotated box and its shadow, and the chunk command adds exactly one
// input for the drawn layer.

import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import type { Layer } from '../../../utils/sceneSchema';
import { chunkArgs, planChunks } from '../planChunks';
import { allowedUrl } from '../netGuard';
import { captionRuns, clockAt, frameRuns, phasedRuns, withCaptions, TRANSITION_FRAMES, layerBounds, motionOf, overlayTracks, paintedRect, piecesOf, planStretches, videoSoundCuts, videoTime } from '../planOverlays';
import { FPS, frameCuts, SAMPLE_RATE, SAMPLES_PER_FRAME } from '../planTimeline';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
function doc(input: unknown, duration = 7200): EditDoc {
  const r = sanitizeEditDoc(input, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
const layer = (type: string, props: Record<string, unknown> = {}, at: Record<string, unknown> = {}) => ({ type, x: 10, y: 10, w: 20, h: 20, visible: true, props, ...at });

/** The editor's rule, written the frontend's way (lib/edit/doc.ts locate + overlays.ts overlaysAt), to compare against the frame grid. */
function previewShows(d: EditDoc, start: number, end: number, edited: number): boolean {
  let at = 0;
  const spans = d.clips.map((c) => { const from = at; at += c.end - c.start; return { c, from, to: at }; });
  const t = Math.min(Math.max(0, edited), at);
  const hit = spans.find((s) => t < s.to - 0.0005) ?? spans[spans.length - 1];
  const source = Math.min(hit.c.end, Math.max(hit.c.start, hit.c.start + (t - hit.from)));
  return source >= start - 0.0005 && source < end - 0.0005;
}

// 1. On screen on the right frames: cut through, hidden by a cut, split by a reordered clip.
const d1 = doc({ clips: [{ start: 0, end: 6 }, { start: 10, end: 16 }, { start: 6.5, end: 9.5 }, { start: 17, end: 22 }], overlays: [{ start: 5, end: 11, layer: layer('text', { text: 'x' }) }] }, 22);
const cuts1 = frameCuts(d1);
const runs1 = frameRuns(cuts1, 5, 11);
check(JSON.stringify(runs1) === JSON.stringify([{ from: 150, to: 210 }, { from: 360, to: 450 }]), 'cut through and split by a reordered clip: two runs on the right frames', runs1);
let mismatch = 0;
for (let f = 0; f < 600; f++) {
  const shown = runs1.some((r) => f >= r.from && f < r.to);
  if (shown !== previewShows(d1, 5, 11, f / FPS)) mismatch++;
}
check(mismatch === 0, 'every frame of the edit agrees with the editor\'s rule', mismatch);
check(frameRuns(cuts1, 6.1, 6.4).length === 0, 'an overlay under a cut is not drawn at all');

// 2. The clock counts kept pieces only, as the preview does.
const p1 = piecesOf(d1, 5, 11);
check(Math.abs(clockAt(p1, 5.5) - 0.5) < 1e-9 && Math.abs(clockAt(p1, 12) - 2) < 1e-9 && Math.abs(clockAt(p1, 13.5) - 3.5) < 1e-9, 'clock: 2 s seen before the reordered clip, then it continues there', [clockAt(p1, 5.5), clockAt(p1, 12), clockAt(p1, 13.5)]);

// 3. Two hours, 286 cuts: frames and clocks agree with the preview's rule everywhere, no drift.
const clips: Array<{ start: number; end: number }> = [];
for (let t = 0; t < 7190; t += 25.137) clips.push({ start: t, end: Math.min(7200, t + 23.411) });
const long = doc({ clips, overlays: [{ start: 0, end: 7200, layer: layer('image', { src: '/api/setups/assets/a.png' }) }, { start: 3600.25, end: 3700.5, layer: layer('widget', { kind: 'countdown', until: 30000 }) }] });
const tracks = overlayTracks(long, frameCuts(long), []);
const total = frameCuts(long).reduce((s, c) => s + c.frames, 0);
let worst = 0;
let wrong = 0;
for (let f = 0; f < total; f += 7) {
  const shown = tracks[1].runs.some((r) => f >= r.from && f < r.to);
  if (shown !== previewShows(long, 3600.25, 3700.5, f / FPS)) wrong++;
  if (shown) worst = Math.max(worst, Math.abs(clockAt(tracks[1].pieces, f / FPS) - clockAt(piecesOf(long, 3600.25, 3700.5), f / FPS)));
}
check(wrong === 0 && worst < 1e-9, '2 h, 286 cuts: on screen on the same frames as the preview', { wrong, worst });

// 4. Stretches: a whole-edit logo is one stretch per chunk; a countdown changes once a second; a ticker every frame.
const chunks = planChunks([{ startFrame: 0, frames: total, srcStart: 0, tiles: [] }]);
const logoOnly = overlayTracks(long, frameCuts(long), []).slice(0, 1);
const counts = chunks.map((c) => planStretches(logoOnly, c.startFrame, c.frames).length);
check(counts.every((n) => n === 1), 'a whole-edit logo is drawn once per chunk', counts.slice(0, 5));
const cd = doc({ clips: [{ start: 0, end: 20 }], overlays: [{ start: 2, end: 12, layer: layer('widget', { kind: 'countdown', until: 4500 }) }, { start: 0, end: 20, layer: layer('widget', { kind: 'ticker', text: 'x', speed: 10 }) }] }, 20);
const cdTracks = overlayTracks(cd, frameCuts(cd), []);
const countdown = planStretches([cdTracks[0]], 0, 600).filter((s) => s.items.length);
check(countdown.length === 6 && countdown.map((s) => s.frames).join() === '15,30,30,30,30,165', 'countdown: 00:05 for half a second, then one stretch per second, then done (the preview\'s tenths and ceil rule)', countdown.map((s) => s.frames));
check(planStretches([cdTracks[1]], 0, 600).length === 600, 'ticker: a stretch per frame');
check(planStretches(cdTracks, 0, 60)[0].items.length === 1 && planStretches(cdTracks, 60, 30)[0].items.length === 2, 'items appear on the frame their overlay starts');
const slides = doc({ clips: [{ start: 0, end: 20 }], overlays: [{ start: 0, end: 20, layer: layer('slideshow', { srcs: '/api/setups/assets/a.png|/api/setups/assets/b.png', seconds: 3 }) }] }, 20);
check(planStretches(overlayTracks(slides, frameCuts(slides), []), 0, 600).map((s) => s.frames).join() === '90,90,90,90,90,90,60', 'slideshow: a new image every 3 s');

// 5. How layers change over time, scenes included.
const scene = { id: 's', name: 's', layers: [{ ...layer('widget', { kind: 'ticker' }), id: 't', name: 't', rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, locked: false, flipH: false, flipV: false, volume: 1, muted: false, filters: [] }] } as unknown as Parameters<typeof motionOf>[1][number];
const L = (type: string, props: Record<string, unknown> = {}) => ({ ...layer(type, props), id: 'x', name: 'x' }) as unknown as Layer;
check(motionOf(L('image'), []) === 'static' && motionOf(L('widget', { kind: 'lowerThird' }), []) === 'static' && motionOf(L('widget', { kind: 'clock' }), []) === 'tenths'
  && motionOf(L('web'), []) === 'live' && motionOf(L('widget', { kind: 'custom' }), []) === 'live' && motionOf(L('video'), []) === 'video'
  && motionOf(L('scene', { sceneId: 's' }), [scene]) === 'frame', 'motion per kind, a scene takes what it shows');

// 6. A video overlay's sound: looped, or silent after its end, placed where the overlay is.
const vdoc = doc({ clips: [{ start: 0, end: 10 }, { start: 20, end: 30 }], overlays: [{ start: 8, end: 22, layer: layer('video', { src: '/api/setups/assets/v.mp4', loop: true }) }] }, 30);
const vt = overlayTracks(vdoc, frameCuts(vdoc), [])[0];
const looped = videoSoundCuts(vt, 3, true);
check(looped.length === 2 && looped[0].destSample === 8 * SAMPLE_RATE && looped[0].srcSample === 0 && looped[0].samples === 3 * SAMPLE_RATE && looped[1].srcSample === 0 && looped[1].samples === SAMPLE_RATE,
  'looped sound: plays 3 s, starts again, continues across the cut', looped);
const held = videoSoundCuts(vt, 3, false);
check(held.length === 1 && held[0].samples === Math.floor((3) * SAMPLE_RATE), 'not looped: silent once the file has ended', held);
check(videoTime(7.5, 3, true) === 1.5 && Math.abs(videoTime(7.5, 3, false) - 2.96) < 1e-9, 'picture: loop wraps, hold stops 40 ms before the end (useOverlayClock.ts)');
check(looped.every((c) => c.destSample % SAMPLES_PER_FRAME === 0 || c.destSample === looped[1].destSample), 'sound starts on its frame');

// 7. The painted area holds a rotated box and its shadow, on even pixels.
const rotated = { ...L('image'), x: 40, y: 40, w: 20, h: 20, rotation: 45, filters: [] } as Layer;
const b = layerBounds(rotated, { w: 1920, h: 1080 });
check(Math.abs((b.x1 - b.x0) / 2 - ((384 + 216) * Math.SQRT1_2) / 2) < 0.01 && Math.abs((b.x0 + b.x1) / 2 - 960) < 0.01, 'rotated box bounds: about its centre', b);
const r = paintedRect([{ ...rotated, filters: [{ id: 'f', type: 'shadow', on: true, size: 20, color: '#000' }] } as Layer], { w: 1920, h: 1080 });
check(Boolean(r) && r!.x % 2 === 0 && r!.y % 2 === 0 && r!.w % 2 === 0 && r!.h % 2 === 0 && r!.x < b.x0 && r!.x + r!.w > b.x1, 'painted area: even pixels, shadow included', r);

// 8. The chunk command: one more input, laid over the people on the chunk's frames.
const [chunk] = planChunks([{ startFrame: 0, frames: 90, srcStart: 0, tiles: [{ seatId: 'a', personId: 'a', kind: 'camera', trackId: 't', x: 0, y: 0, w: 1920, h: 1080 }] }]);
const args = chunkArgs(chunk, { w: 1920, h: 1080 }, () => 'in.mp4', 'out.mp4', undefined, { list: 'ov.txt', x: 100, y: 40 });
const graph = args[args.indexOf('-filter_complex') + 1];
check(args.filter((a) => a === '-i').length === 2 && args.includes('concat') && /\[1:v:0\]format=yuva420p,fps=30:start_time=0,trim=end_frame=90/.test(graph) && /overlay=x=100:y=40:eof_action=repeat,format=yuv420p\[v\]/.test(graph), 'chunk graph adds the drawn layer', graph);
check(!chunkArgs(chunk, { w: 1920, h: 1080 }, () => 'in.mp4', 'out.mp4').join(' ').includes('ov.txt'), 'without overlays the chunk command is unchanged');

// 9. Captions: runs from per-frame keys, the colour fade after each change drawn frame by frame, stretches cut where the caption changes.
const runs = captionRuns(['', 'q1|a', 'q1|a', 'q1|b', 'q1|b', 'q1|b', 'q1|b', 'q1|b', 'q1|b', 'q1|b', '', 'q2|c', 'q3|d', 'q3|d'], 100);
check(JSON.stringify(runs) === JSON.stringify([{ from: 101, to: 103, key: 'q1|a' }, { from: 103, to: 110, key: 'q1|b' }, { from: 111, to: 112, key: 'q2|c' }, { from: 112, to: 114, key: 'q3|d' }]), 'caption runs', runs);
const phased = phasedRuns(runs);
check(phased.length === 9 && phased[1].phase === 0 && phased[5].phase === 4 && phased[6].phase === TRANSITION_FRAMES && phased[6].from === 108 && phased[0].phase === TRANSITION_FRAMES && phased[8].phase === TRANSITION_FRAMES, 'a word change inside a cue is drawn frame by frame through the fade; a new cue, or one that appears from nothing, is not', phased);
const split = withCaptions([{ startFrame: 100, frames: 14, key: 'k', items: [] }], phased);
check(split.reduce((n, s2) => n + s2.frames, 0) === 14 && split.filter((s2) => s2.caption).length === 9 && split[0].caption === '', 'stretches cut where the caption changes, none lost', split.map((s2) => [s2.startFrame, s2.frames, s2.caption]));

// 10. What the browser may load for a web page or image an edit names.
const refused = (u: string) => { try { allowedUrl(u, false); return false; } catch { return true; } };
check(['http://example.com/', 'https://127.0.0.1/', 'https://10.0.0.5/', 'https://169.254.169.254/latest/', 'https://[::1]/', 'https://localhost:8000/', 'https://redis.internal/', 'https://u:p@example.com/'].every(refused) && !refused('https://example.com/'), 'browser sources: https only, nothing inside the network');
check(!(() => { try { allowedUrl('https://localhost:3000/export-layer', true); return false; } catch { return true; } })(), 'the layer page itself (trusted) may be local');

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
