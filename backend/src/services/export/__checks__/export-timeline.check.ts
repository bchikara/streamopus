// Standalone check for the timeline export (../timelineModel.ts, ../writeFcpxml.ts, ../writeXmeml.ts, ../timelineJob.ts mediaListText).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-timeline.check.ts
//
// Asserts: rates and frame durations at 23.976, 24, 25, 29.97, 30, 50, 59.94 and 60 as exact rationals; drop and
// non-drop timecode; cuts per person on lanes with the file's in point on the frame grid at every rate (no drift);
// gaps where another source plays; speed, reverse and freeze frames as retime; markers and chapters; and both
// files are well-formed with every reference resolved, every clip on a frame boundary, lanes that never overlap
// and lengths that add up to the edit.

import { SOURCE_STRIDE, sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import type { EditSource } from '../../editSource';
import { planSources } from '../planTimeline';
import { buildTimeline, canDrop, fcpTime, fpsOf, frameDuration, rateFor, srcRange, timecode, TIMELINE_RATES, type TimelineModel, type TimelineRate } from '../timelineModel';
import { fcpxmlOf } from '../writeFcpxml';
import { speedPercent, xmemlOf } from '../writeXmeml';
import { mediaListText } from '../timelineText';
import { all, child, parseXml, textOf, type XmlNode } from './xmlTree';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const id = (n: number) => n.toString(16).padStart(24, '0');
const [MAIN, OTHER, HOST, GUEST] = [id(1), id(2), id(10), id(11)];
const S = SOURCE_STRIDE;
const known = new Map([[OTHER, 30]]);
function doc(input: unknown): EditDoc {
  const r = sanitizeEditDoc(input, 120, known, MAIN);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
const R = (timebase: number, ntsc = false): TimelineRate => ({ timebase, ntsc });
const media = (trackId: string, extra: Record<string, unknown> = {}) => ({ trackId, url: '', format: 'video/mp4', duration: 120, width: 1920, height: 1080, ...extra });
const main: Pick<EditSource, 'people' | 'recordingId' | 'title'> = {
  recordingId: MAIN, title: 'Take 1',
  people: [{ id: HOST, name: 'Ann', video: media('ann-v'), audio: media('ann-a', { format: 'audio/wav' }) }, { id: GUEST, name: 'Bo', video: media('bo-v', { hasAudio: true }) }],
};
const other = { recordingId: OTHER, title: 'Take 2', at: S, people: [{ id: HOST, name: 'Ann', video: media('ann2-v', { hasAudio: true }) }] };
const one = planSources(main);
const two = planSources(main, [other]);

// Rates, frame durations, times.
check(JSON.stringify(TIMELINE_RATES.map((r) => Number(fpsOf(r).toFixed(3)))) === JSON.stringify([23.976, 24, 25, 29.97, 30, 50, 59.94, 60]), 'the eight standard rates');
check(JSON.stringify([frameDuration(R(24, true)), frameDuration(R(30, true)), frameDuration(R(60, true)), frameDuration(R(25))]) === JSON.stringify([[1001, 24000], [1001, 30000], [1001, 60000], [1, 25]]), 'NTSC frames are 1001/N000 seconds');
check(JSON.stringify([rateFor(23.976), rateFor(23.98), rateFor(29.97), rateFor(59.94), rateFor(25), rateFor(null), rateFor(120), rateFor(48)]) === JSON.stringify([R(24, true), R(24, true), R(30, true), R(60, true), R(25), R(30), R(60), R(50)]), 'footage rates snap to the nearest standard one');
check([fcpTime(0, R(30)), fcpTime(30, R(30)), fcpTime(1, R(30, true)), fcpTime(24, R(24, true)), fcpTime(3, R(25)), fcpTime(45, R(30))].join(' ') === '0s 1s 1001/30000s 1001/1000s 3/25s 3/2s', 'FCPXML times are exact, reduced rationals');
check(timecode(3600 * 30, R(30)) === '01:00:00:00' && timecode(26, R(25)) === '00:00:01:01' && timecode(61, R(60)) === '00:00:01:01' && timecode(47, R(24, true)) === '00:00:01:23', 'non-drop timecode');
check(timecode(1799, R(30, true), true) === '00:00:59;29' && timecode(1800, R(30, true), true) === '00:01:00;02' && timecode(17982, R(30, true), true) === '00:10:00;00', 'drop-frame timecode at 29.97 skips ;00 and ;01 each minute but every tenth');
check(timecode(3600, R(60, true), true) === '00:01:00;04' && timecode(107892, R(30, true), true) === '01:00:00;00', 'drop-frame at 59.94, and an hour of 29.97 DF is 01:00:00;00');
check(canDrop(R(30, true)) && !canDrop(R(24, true)) && !canDrop(R(30)) && timecode(1800, R(30), true) === '00:01:00:00', 'drop-frame only where it exists');

// A two-cut edit at every rate: frames from the start of the edit, in points on the grid.
const twoCuts = doc({ clips: [{ id: 'a', start: 0, end: 4.2 }, { id: 'b', start: 10.5, end: 12.75 }] });
for (const rate of TIMELINE_RATES) {
  const fps = fpsOf(rate);
  const m = buildTimeline({ doc: twoCuts, sources: one, rate, name: 'Cut' });
  const cam = m.video.find((l) => l.id === `${HOST}:camera`);
  const label = `${Number(fps.toFixed(3))} fps`;
  check(m.totalFrames === Math.round(6.45 * fps), `${label}: the edit is its length in frames`, m.totalFrames);
  check(cam?.clips.length === 2 && cam.clips[0].start === 0 && cam.clips[0].frames === Math.round(4.2 * fps) && cam.clips[1].start === Math.round(4.2 * fps) && cam.clips[1].frames === m.totalFrames - Math.round(4.2 * fps), `${label}: two cuts, back to back`, cam?.clips);
  check(cam?.clips[1].srcIn === Math.round(10.5 * fps), `${label}: the second cut starts at its moment of the file`, cam?.clips[1].srcIn);
  check(m.video.length === 2 && m.audio.length === 2 && m.media.length === 3, `${label}: a lane per camera and per voice; Bo's sound is read from his camera file`, [m.video.length, m.audio.length, m.media.length]);
  validateFcpxml(m, label);
  validateXmeml(m, label);
}

// Lanes, gaps and names with two sources.
const mixed = doc({ sources: [{ id: OTHER, at: S }], clips: [{ start: 0, end: 4 }, { start: S + 10, end: S + 12 }, { start: 20, end: 21 }], people: { [GUEST]: { volume: 0.5 } } });
const m2 = buildTimeline({ doc: mixed, sources: two, rate: R(30), name: 'Two' });
const bo = m2.video.find((l) => l.id === `${GUEST}:camera`);
check(bo?.clips.length === 2 && bo.clips[0].start === 0 && bo.clips[1].start === 180, 'a person not in the added source has a gap on their lane while it plays', bo?.clips.map((c) => c.start));
const annCam = m2.video.find((l) => l.id === `${HOST}:camera`);
check(annCam?.clips.map((c) => c.media).join(',') === 'ann-v,ann2-v,ann-v' && annCam.clips[1].srcIn === 300, 'one person keeps one lane across sources; the added file is read at its own time', annCam?.clips.map((c) => [c.media, c.srcIn]));
check(m2.media.map((x) => x.file).join('|') === 'Ann camera.mp4|Ann sound.wav|Bo camera.mp4|Ann camera 2.mp4', 'file names are unique and say whose they are', m2.media.map((x) => x.file));
check(m2.audio.find((l) => l.id === `${GUEST}:sound`)?.clips.every((c) => c.gain === 0.5 && c.enabled) === true, "a person's volume goes with their sound clips");
const muted = buildTimeline({ doc: doc({ clips: [{ start: 0, end: 4 }], people: { [HOST]: { muted: true }, [GUEST]: { hidden: true } } }), sources: one, rate: R(30), name: 'M' });
check(muted.audio.find((l) => l.id === `${HOST}:sound`)?.clips[0].enabled === false && !muted.video.some((l) => l.id === `${GUEST}:camera`), 'muted sound is kept switched off; a hidden camera is left out');

// Speed, reverse, freeze.
const timed = doc({ clips: [{ start: 0, end: 4, speed: 2 }, { start: 10, end: 12, reverse: true }, { start: 20, end: 20.5, hold: 3 }, { start: 30, end: 33, speed: 0.5 }] });
const m3 = buildTimeline({ doc: timed, sources: one, rate: R(25), name: 'Timed' });
const c3 = m3.video.find((l) => l.id === `${HOST}:camera`)?.clips ?? [];
check(c3.map((c) => [c.start, c.frames, c.rate]).join(';') === '0,50,2;50,50,-1;100,75,0;175,150,0.5', 'speed, reverse and freeze carry their rate', c3.map((c) => [c.start, c.frames, c.rate]));
check(JSON.stringify(c3.map((c) => srcRange(c))) === JSON.stringify([{ lo: 0, hi: 100 }, { lo: 250, hi: 300 }, { lo: 500, hi: 501 }, { lo: 750, hi: 825 }]), 'each reads the right file frames', c3.map((c) => srcRange(c)));
check(c3.map((c) => speedPercent(c)).join(',') === `200,100,${Math.round(10000 / 75) / 100},50`, 'speed in percent (a freeze reads one frame over its length)', c3.map((c) => speedPercent(c)));
check(m3.audio.find((l) => l.id === `${HOST}:sound`)?.clips.map((c) => c.start).join(',') === '0,175', 'reversed and frozen stretches are silent: gaps on the sound lanes');
const fx = fcpxmlOf(m3);
check((fx.match(/<timeMap>/g) ?? []).length === 12 && fx.includes('<timept time="2s" value="4s" interp="linear"/>') && fx.includes('<timept time="0s" value="12s" interp="linear"/>') && fx.includes('<timept time="3s" value="20s" interp="linear"/>'), 'FCPXML: retime as timeMap (2x, reverse from 12 s, freeze at 20 s)');
const xm = xmemlOf(m3);
check(xm.includes('<value>200</value>') && xm.includes('<value>TRUE</value>') && xm.includes('<value>50</value>'), 'xmeml: Time Remap speed and reverse');
validateFcpxml(m3, 'timed');
validateXmeml(m3, 'timed');

// Markers and chapters.
const marked = doc({ clips: [{ start: 10, end: 20 }, { start: 40, end: 50 }], markers: [{ id: 'm1', at: 45, label: 'Good bit' }, { id: 'm2', at: 30, label: 'Cut away' }] });
const m4 = buildTimeline({ doc: marked, sources: one, rate: R(30, true), name: 'Marks', chapters: [{ startSec: 0, title: 'Intro' }, { startSec: 40, title: 'Part 2' }] });
const fps4 = fpsOf(R(30, true));
check(JSON.stringify(m4.markers) === JSON.stringify([{ frame: 0, name: 'Intro', chapter: true }, { frame: Math.round(10 * fps4), name: 'Part 2', chapter: true }, { frame: Math.round(15 * fps4), name: 'Good bit', chapter: false }]), 'chapters and kept markers where they play; a cut marker is left out', m4.markers);
check(fcpxmlOf(m4).includes('<chapter-marker start="0s"') && (xmemlOf(m4).match(/<marker>/g) ?? []).length === 3, 'chapter markers in FCPXML, sequence markers in xmeml');
validateFcpxml(m4, 'markers');
validateXmeml(m4, 'markers');

// Escaping and the media list.
const odd = buildTimeline({ doc: twoCuts, sources: planSources({ ...main, people: [{ ...main.people[0], name: 'R&D <"Ann">' }] }), rate: R(30), name: 'Q&A "live"' });
check(fcpxmlOf(odd).includes('Q&amp;A &quot;live&quot;') && xmemlOf(odd).includes('R&amp;D'), 'names are escaped');
validateFcpxml(odd, 'escaped');
validateXmeml(odd, 'escaped');
const list = mediaListText(m2, 'fcpxml', new Map([['ann-v', 'https://x/ann']]), new Date('2026-11-25T00:00:00Z'));
check(list.includes('until 2026-12-02') && list.includes('- Ann camera.mp4\n  https://x/ann') && list.includes('Ann sound.wav\n  no link'), 'the media list: every file, its link, when the links end', list);

function frames(t: string | undefined, fps: number, label: string): number {
  const m = /^(-?\d+)(?:\/(\d+))?s$/.exec(t ?? '');
  if (!m) { check(false, `${label}: a time "${t}" is a rational`); return NaN; }
  const f = (Number(m[1]) / Number(m[2] ?? 1)) * fps;
  check(Math.abs(f - Math.round(f)) < 1e-6, `${label}: ${t} is on a frame boundary`);
  return Math.round(f);
}

function validateFcpxml(m: TimelineModel, label: string): void {
  let root: XmlNode;
  try { root = parseXml(fcpxmlOf(m)); } catch (e) { check(false, `${label}: FCPXML is well-formed`, (e as Error).message); return; }
  const fps = fpsOf(m.rate);
  const [n, d] = frameDuration(m.rate);
  const format = all(root, 'format')[0];
  check(root.name === 'fcpxml' && root.attrs.version === '1.10' && format?.attrs.frameDuration === `${n}/${d}s`, `${label}: fcpxml 1.10 with the rate's frame duration`);
  const assets = new Map(all(root, 'asset').map((a) => [a.attrs.id, a]));
  check(assets.size === m.media.length && [...assets.values()].every((a) => child(a, 'media-rep')?.attrs.src?.startsWith('./')), `${label}: one asset per file, each pointing next to the timeline`);
  const seq = all(root, 'sequence')[0];
  const gap = all(root, 'gap')[0];
  const total = frames(seq?.attrs.duration, fps, label);
  check(total === m.totalFrames && frames(gap?.attrs.duration, fps, label) === total, `${label}: sequence and storyline are the edit's length`);
  const clips = gap.children.filter((c) => c.name === 'asset-clip' || c.name === 'video');
  check(clips.length === [...m.video, ...m.audio].reduce((s, l) => s + l.clips.length, 0) && clips.every((c) => assets.has(c.attrs.ref)), `${label}: every clip is there and its asset exists`);
  const byLane = new Map<string, Array<[number, number]>>();
  for (const c of clips) {
    const at = frames(c.attrs.offset, fps, label);
    const len = frames(c.attrs.duration, fps, label);
    frames(c.attrs.start, fps, label);
    byLane.set(c.attrs.lane, [...(byLane.get(c.attrs.lane) ?? []), [at, at + len]]);
  }
  const fits = [...byLane.values()].every((spans) => spans.sort((a, b) => a[0] - b[0]).every((s, i) => s[1] <= total && (i === 0 || spans[i - 1][1] <= s[0])));
  check(fits, `${label}: clips on a lane never overlap and end inside the edit`);
  check(byLane.size === m.video.length + m.audio.length, `${label}: one lane per track`);
}

function validateXmeml(m: TimelineModel, label: string): void {
  let root: XmlNode;
  try { root = parseXml(xmemlOf(m)); } catch (e) { check(false, `${label}: xmeml is well-formed`, (e as Error).message); return; }
  const seq = child(root, 'sequence') as XmlNode;
  const rate = child(seq, 'rate') as XmlNode;
  check(root.name === 'xmeml' && root.attrs.version === '4' && textOf(rate, 'timebase') === String(m.rate.timebase) && textOf(rate, 'ntsc') === (m.rate.ntsc ? 'TRUE' : 'FALSE'), `${label}: xmeml 4 with timebase and ntsc`);
  check(Number(textOf(seq, 'duration')) === m.totalFrames, `${label}: sequence duration in frames`);
  const media = child(seq, 'media') as XmlNode;
  const tracks = [...all(child(media, 'video') as XmlNode, 'track'), ...all(child(media, 'audio') as XmlNode, 'track')];
  check(tracks.length === m.video.length + m.audio.length, `${label}: a track per lane`);
  const defined = new Set<string>();
  let ok = true;
  for (const t of tracks) {
    let last = 0;
    for (const ci of t.children) {
      const [start, end, inn, out] = ['start', 'end', 'in', 'out'].map((k) => Number(textOf(ci, k)));
      const file = child(ci, 'file') as XmlNode;
      if (file.children.length) defined.add(file.attrs.id);
      else if (!defined.has(file.attrs.id)) ok = false;
      const speed = all(ci, 'parameter').find((p) => textOf(p, 'parameterid') === 'speed');
      const ratio = speed ? Number(textOf(speed, 'value')) / 100 : 1;
      if (start < last || end <= start || end > m.totalFrames || out <= inn || inn < 0) ok = false;
      if (Math.abs((out - inn) - (end - start) * ratio) > 0.51) ok = false;
      last = end;
    }
  }
  check(ok, `${label}: clip items in order, inside the edit, in/out matching length times speed, files described before reuse`);
}

process.stdout.write(`export-timeline: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
