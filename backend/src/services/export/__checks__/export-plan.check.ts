// Standalone check for the export planner (../planTimeline.ts, ../planChunks.ts, ../planAudio.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-plan.check.ts
//
// Asserts what an export relies on: cuts land on the frame nearest to where
// the editor shows them however many there are (no drift), picture and sound
// of every part cover the same span, a layout change inside a clip splits it
// on the right frame, hidden people are not drawn and muted people are not
// heard, a long edit is cut into small ffmpeg commands, and the sound graph
// places, fades and ducks added sounds.

import { sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import type { EditSource } from '../../editSource';
import {
  audioEncodeArgs, crossfadeGains, CUT_FADE_SAMPLES, gainLimitFilter, limiterFilter, measureFilter, mixGraph, parseEbur128, plannedSounds, quietExpr, quietRanges, sliceCuts,
} from '../planAudio';
import { CHUNK_FRAMES, CHUNK_INPUTS, chunkArgs, concatList, planChunks } from '../planChunks';
import { allows4k, canvasFor, FPS, frameCuts, planSolo, planTimeline, SAMPLES_PER_FRAME, seatsOf, voicesOf } from '../planTimeline';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const id = (n: number) => n.toString(16).padStart(24, '0');
const [A, B, C, D] = [id(1), id(2), id(3), id(4)];
function doc(input: unknown, duration = 7200): EditDoc {
  const r = sanitizeEditDoc(input, duration);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
type People = EditSource['people'];
const media = (trackId: string, extra: Record<string, unknown> = {}) => ({ trackId, url: '', format: 'video/mp4', duration: 7200, ...extra });
const four: People = [
  { id: A, name: 'Ann', video: media('va', { width: 1920, height: 1080 }), audio: media('aa') },
  { id: B, name: 'Bo', video: media('vb', { hasAudio: true }) },
  { id: C, name: 'Cy', audio: media('ac') },
  { id: D, name: 'Di', video: media('vd'), screen: media('sd'), audio: media('ad') },
];
const source = { people: four };

// Cuts on the frame grid.
const simple = doc({ clips: [{ start: 10.2, end: 15.7 }, { start: 40.05, end: 44.5 }, { start: 2.5, end: 6.25 }] });
const cuts = frameCuts(simple);
check(JSON.stringify(cuts.map((c) => [c.startFrame, c.frames, c.srcStart])) === JSON.stringify([[0, 165, 10.2], [165, 134, 40.05], [299, 112, 2.5]]), 'cuts: frames and order (a reorder is kept)', cuts);
const joined = frameCuts(doc({ clips: [{ start: 1, end: 2.01 }, { start: 2.01, end: 3 }, { start: 3.001, end: 4 }, { start: 5, end: 6 }] }));
check(joined.length === 2 && joined[0].frames === 90 && joined[1].srcStart === 5, 'clips with nothing removed between them are one run', joined);

// No drift over a long edit with hundreds of cuts.
let seed = 7;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const many: Array<{ start: number; end: number }> = [];
for (let i = 0; i < 400; i++) { const start = Math.round(rand() * 7000 * 1000) / 1000; many.push({ start, end: Math.round((start + 0.07 + rand() * 40) * 1000) / 1000 }); }
const long = doc({ clips: many });
const longCuts = frameCuts(long);
let edited = 0;
let worst = 0;
long.clips.forEach((c, i) => { worst = Math.max(worst, Math.abs(longCuts[i].startFrame / FPS - edited)); edited += c.end - c.start; });
check(longCuts.length === 400, '400 separate cuts stay 400', longCuts.length);
check(worst <= 0.5 / FPS + 1e-9, 'every cut starts within half a frame of its edited time', worst);
const longPlan = planTimeline(long, source);
check(longPlan.totalFrames === Math.round(edited * FPS) && Math.abs(longPlan.durationSec - edited) <= 0.5 / FPS + 1e-9, 'the total is the edited length to the frame', [longPlan.totalFrames, edited * FPS]);
check(longCuts.every((c, i) => i === 0 || c.startFrame === longCuts[i - 1].startFrame + longCuts[i - 1].frames), 'cuts follow each other with no gap and no overlap');
const slices = sliceCuts(longCuts);
check(slices.every((s, i) => s.samples === longCuts[i].frames * SAMPLES_PER_FRAME && s.destSample === longCuts[i].startFrame * SAMPLES_PER_FRAME && s.srcSample === Math.round(longCuts[i].srcStart * 48000)), 'sound: each cut is exactly its frames long, at its frame, from its source sample');
const segFrames = longPlan.segments.reduce((sum, s) => sum + s.frames, 0);
check(segFrames === longPlan.totalFrames && longPlan.segments.every((s, i) => i === 0 || s.startFrame === longPlan.segments[i - 1].startFrame + longPlan.segments[i - 1].frames), 'picture segments cover the same frames as the sound cuts');

// Layout changes.
const laid = doc({
  clips: [{ start: 10, end: 20 }, { start: 30, end: 40 }],
  layouts: [{ at: 0, kind: 'grid' }, { at: 14.5, kind: 'speaker', focus: B }, { at: 25, kind: 'solo', focus: A }, { at: 30, kind: 'pip', focus: D }],
  people: { [C]: { hidden: true } },
});
const plan = planTimeline(laid, source);
check(plan.segments.length === 3, 'a layout change inside a clip splits it; one in a removed part does not', plan.segments.map((s) => [s.startFrame, s.frames]));
check(plan.segments[1].startFrame === 135 && plan.segments[1].srcStart === 14.5 && plan.segments[0].frames === 135, 'the split is on the frame of the change', plan.segments[1]);
const big = (s: typeof plan.segments[number], person: string, kind = 'camera') => s.tiles.find((t) => t.personId === person && t.kind === kind);
check((big(plan.segments[1], B)?.w ?? 0) > (big(plan.segments[1], A)?.w ?? 0) * 2, 'speaker: the focus is the large tile');
check(plan.segments[2].tiles[0].personId === D && plan.segments[2].tiles[0].w > 1800 && plan.segments[2].tiles.length === 3, 'picture in picture: the large picture is drawn first, insets after it; a shared screen is left out', plan.segments[2].tiles);
check(plan.segments.every((s) => s.tiles.every((t) => t.personId !== C)), 'a hidden person is not on the canvas');
check(plan.segments.every((s) => s.tiles.every((t) => t.x % 2 === 0 && t.y % 2 === 0 && t.w % 2 === 0 && t.h % 2 === 0 && t.x + t.w <= 1920 && t.y + t.h <= 1080)), 'tiles are on even pixels inside the canvas');
const soloDoc = doc({ clips: [{ start: 0, end: 5 }], layouts: [{ at: 0, kind: 'solo', focus: D }] });
check(planTimeline(soloDoc, source).segments[0].tiles.length === 1 && planTimeline(soloDoc, source).segments[0].tiles[0].trackId === 'vd', 'solo: only the focus is drawn');
const sameLook = doc({ clips: [{ start: 0, end: 10 }], layouts: [{ at: 0, kind: 'grid' }, { at: 5, kind: 'grid' }] });
check(planTimeline(sameLook, source).segments.length === 1, 'a layout entry that changes nothing does not split the picture');

// People.
const seats = seatsOf(source, doc({ clips: [{ start: 0, end: 5 }] }));
check(seats.map((s) => `${s.kind}:${s.trackId ?? '-'}`).join(' ') === 'camera:va camera:vb voice:- camera:vd screen:sd', 'seats: cameras, a plain tile for someone with no picture, screens after their person', seats);
const mixed = doc({ clips: [{ start: 0, end: 5 }], people: { [A]: { muted: true }, [B]: { volume: 0.5 }, [C]: { hidden: true }, [D]: { volume: 0 } } });
const voices = voicesOf(source, mixed);
check(JSON.stringify(voices.map((v) => [v.personId, v.trackId, v.gain])) === JSON.stringify([[B, 'vb', 0.5], [C, 'ac', 1]]), 'voices: muted and silent people are left out, a hidden person is still heard, sound inside a picture file is used', voices);

// Canvases.
check(JSON.stringify([canvasFor('landscape', '720p'), canvasFor('portrait', '1080p'), canvasFor('square', '4k')]) === JSON.stringify([{ w: 1280, h: 720 }, { w: 1080, h: 1920 }, { w: 2160, h: 2160 }]), 'canvas sizes');
check(!allows4k(source) && allows4k({ people: [{ id: A, name: 'A', video: media('v', { width: 3840, height: 2160 }) }] }), '4K only when someone was recorded at 1440p or more');
const soloTrack = planSolo(simple, 'va', { width: 2560, height: 1440 }, A);
check(soloTrack.canvas.w === 1920 && soloTrack.canvas.h === 1080 && soloTrack.segments.length === 3 && soloTrack.segments[0].tiles[0].w === 1920, 'a person\'s own track keeps its shape, at most 1920 long', soloTrack.canvas);
check(JSON.stringify(planTimeline(doc({ clips: [{ start: 0, end: 5 }], captions: { on: true }, audio: { enhance: true } }), source).skipped) === '[]', 'nothing the edit asks for is left out (captions and overlays are drawn, sound clean-up is applied)');

// Chunks.
const chunks = planChunks(longPlan.segments);
check(chunks.reduce((sum, c) => sum + c.frames, 0) === longPlan.totalFrames, 'chunks cover every frame');
check(chunks.every((c) => c.frames <= CHUNK_FRAMES && c.frames === c.pieces.reduce((s, p) => s + p.frames, 0)), 'no chunk is longer than two minutes');
check(chunks.every((c) => c.pieces.length === 1 || c.pieces.reduce((s, p) => s + p.tiles.filter((t) => t.trackId).length, 0) <= CHUNK_INPUTS), 'no chunk opens more files than allowed');
check(chunks.every((c, i) => c.index === i && (i === 0 || c.startFrame === chunks[i - 1].startFrame + chunks[i - 1].frames)), 'chunks follow each other');
const uncut = planChunks(planTimeline(doc({ clips: [{ start: 0, end: 7200 }] }), source).segments);
check(uncut.length === 60 && uncut[1].pieces[0].srcStart === 120 && uncut[59].frames === CHUNK_FRAMES, 'an uncut two-hour take becomes 60 two-minute chunks that continue where the last stopped', uncut.length);
const args = chunks.map((c) => chunkArgs(c, longPlan.canvas, (t) => `https://storage.example/${t}?sig=${'x'.repeat(400)}`, '/tmp/out.mp4'));
check(Math.max(...args.map((a) => a.join(' ').length)) < 60_000, 'the longest command stays far under the system limit', Math.max(...args.map((a) => a.join(' ').length)));
const first = chunkArgs(chunks[0], longPlan.canvas, (t) => `/in/${t}.mp4`, '/tmp/out.mp4');
const pictures = chunks[0].pieces.reduce((s, p) => s + p.tiles.filter((t) => t.trackId).length, 0);
check(first.filter((a) => a === '-i').length === pictures, 'one input per picture on the canvas', [first.filter((a) => a === '-i').length, pictures]);
check(first[first.indexOf('-frames:v') + 1] === String(chunks[0].frames) && first.includes('-an'), 'a chunk is picture only and exactly its frames long');
const graph = first[first.indexOf('-filter_complex') + 1];
check(graph.includes(`concat=n=${chunks[0].pieces.length}:v=1:a=0`) && graph.includes('drawbox') && graph.includes('force_original_aspect_ratio=decrease') && graph.includes('force_original_aspect_ratio=increase'), 'cameras fill their tile, a screen is shown whole, a voice-only person gets a plain tile');
check(!first.includes('-reconnect') && args[0].includes('-reconnect'), 'storage links are read with reconnect and a timeout; local files are not');
check(concatList([{ path: "/tmp/it's.mp4", frames: 45 }]) === "file '/tmp/it'\\''s.mp4'\nduration 1.500000", 'the join list escapes quotes and states each length');

// Sound graph.
const withSounds = doc({
  clips: [{ start: 0, end: 60 }],
  sounds: [
    { src: 'https://cdn.example.com/music.mp3', at: 5, start: 2, end: 32, volume: 0.4, fadeIn: 1, fadeOut: 3, duck: true },
    { src: 'https://cdn.example.com/sting.mp3', at: 0, start: 0, end: 4, volume: 1 },
    { src: 'https://cdn.example.com/late.mp3', at: 61, start: 0, end: 4, volume: 1 },
    { src: 'https://cdn.example.com/silent.mp3', at: 1, start: 0, end: 4, volume: 0 },
  ],
});
const sounds = plannedSounds(withSounds, 60);
check(sounds.length === 2 && sounds[0].duck && sounds[1].input === 1, 'sounds placed after the end, or with no volume, are left out', sounds);
const mix = mixGraph([1, 0.5], sounds, 60 * 48000);
check(mix.includes('[2:a:0]atrim=start=2.000:end=32.000') && mix.includes('adelay=5000:all=1') && mix.includes('afade=t=in:st=0:d=1.000') && mix.includes('afade=t=out:st=27.000:d=3.000') && mix.includes('volume=0.400'), 'a sound is trimmed, faded, set to its volume and placed at its edited time', mix);
check(mix.includes('sidechaincompress') && mix.includes('[toDuck][key]') && mix.includes('[speechOut][s1][ducked]amix=inputs=3'), 'a ducked sound is turned down by the speech; the other is mixed as it is');
check(!mixGraph([1], [sounds[1]], 48000).includes('sidechaincompress'), 'no ducking when no sound asks for it');
check(mix.endsWith(`apad=whole_len=${60 * 48000},atrim=end_sample=${60 * 48000},asetnsamples=n=1024:p=0[mix]`), 'the mix is exactly the edit\'s length');
check(mixGraph([], [], 48000).includes('anullsrc'), 'nobody heard: silence of the right length');
check(mixGraph([1, 0.5], sounds, 60 * 48000, []) === mix, 'no voiceover and nothing quiet: the graph is unchanged');

// Voiceovers recorded in the editor: speech in the mix, and "replace" mutes the people under them.
const withVoice = doc({
  clips: [{ start: 0, end: 60 }],
  sounds: [
    { src: 'https://cdn.example.com/music.mp3', at: 0, start: 0, end: 60, volume: 0.15, duck: true, kind: 'music' },
    { src: 'https://cdn.example.com/vo1.m4a', at: 2, start: 0.05, end: 4.05, volume: 1, kind: 'voice', replace: true, duck: true },
    { src: 'https://cdn.example.com/vo2.m4a', at: 5, start: 0, end: 3, volume: 1, kind: 'voice', replace: true },
    { src: 'https://cdn.example.com/vo3.m4a', at: 20, start: 0, end: 5, volume: 1, kind: 'voice' },
    { src: 'https://cdn.example.com/vo4.m4a', at: 58, start: 0, end: 5, volume: 1, kind: 'voice', replace: true },
  ],
});
const vs = plannedSounds(withVoice, 60);
check(vs[1].voice === true && vs[1].duck === false && vs[3].voice === true && !vs[0].voice, 'a voiceover is planned as speech and never ducked', vs);
const q = quietRanges(withVoice, 60);
check(JSON.stringify(q) === JSON.stringify([{ from: 2, to: 8 }, { from: 58, to: 60 }]), 'quiet stretches: only replacing voiceovers, touching ones merged, cut at the end of the edit', q);
check(quietRanges(withSounds, 60).length === 0, 'no voiceovers: nothing quiet');
check(quietExpr([{ from: 2, to: 8 }]) === '(1-clip(min(t-2.000,8.000-t)/0.020,0,1))', 'the people fade out over 20 ms into a quiet stretch and back at its end', quietExpr([{ from: 2, to: 8 }]));
const vmix = mixGraph([1], vs, 60 * 48000, q);
check(vmix.includes('[p0]anull[people]') && vmix.includes("[people]asetnsamples=n=96:p=0,volume='(1-clip(") && vmix.includes(":eval=frame[quieted]"), 'the people are muted over the quiet stretches', vmix);
check(vmix.includes('[quieted][s1][s2][s3][s4]amix=inputs=5:normalize=0:dropout_transition=0[speech]'), 'voiceovers join the speech after the people are muted (so they key the ducking and are never muted)', vmix);
check(vmix.includes('[s0]anull[toDuck]') && vmix.includes('[speechOut][ducked]amix=inputs=2'), 'only the music is ducked; the voiceovers are in the speech', vmix);
const onlyVoice = mixGraph([], [vs[3]], 48000 * 30, []);
check(onlyVoice.includes('anullsrc=r=48000:cl=stereo,atrim=end_sample=1440000,aformat=sample_fmts=fltp:channel_layouts=stereo[people]') && onlyVoice.includes('[people][s0]amix=inputs=2'), 'a voiceover with nobody else heard still mixes', onlyVoice);
check(measureFilter().includes('ebur128=peak=true'), 'first loudness pass measures');
const second = gainLimitFilter(9.4, -2, 48000);
check(second.includes('volume=9.40dB') && second.includes('aresample=192000,alimiter=limit=0.7943') && second.includes('latency=true') && second.includes('atrim=end_sample=48000,asetnsamples=n=1024:p=0[out]'), 'second loudness pass: one gain, a true-peak limiter that adds no delay, the same length', second);
check(limiterFilter(48000).includes('latency=true') && limiterFilter(48000).includes('atrim=end_sample=48000'), 'no target: a limiter that adds no delay');
const fades = Array.from({ length: CUT_FADE_SAMPLES * 2 }, (_, n) => crossfadeGains(n, CUT_FADE_SAMPLES * 2));
check(fades.every((g) => Math.abs(g.out ** 2 + g.in ** 2 - 1) < 1e-12) && fades[0].out > 0.999 && fades[0].in < 0.01 && fades[fades.length - 1].in > 0.999 && fades.every((g, i) => i === 0 || g.in > fades[i - 1].in), 'a cut crossfades over 8 ms at equal power');
const summary = 'Summary:\n\n  Integrated loudness:\n    I:         -16.2 LUFS\n    Threshold: -26.5 LUFS\n\n  True peak:\n    Peak:       -1.8 dBFS\n';
check(JSON.stringify(parseEbur128(summary)) === JSON.stringify({ integrated: -16.2, truePeak: -1.8 }), 'ebur128 summary is read', parseEbur128(summary));
check(audioEncodeArgs('wav').includes('pcm_s16le') && audioEncodeArgs('mp3').includes('libmp3lame') && audioEncodeArgs('m4a').includes('aac'), 'audio formats');

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
