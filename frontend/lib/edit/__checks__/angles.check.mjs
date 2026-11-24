// Run: node --experimental-strip-types lib/edit/__checks__/angles.check.mjs
// Multicam (lib/edit/angles.ts): angles of a take, the shot at a moment, switches through cuts,
// reorders and speed (they are anchored to SOURCE time), the editing rules (cut, switch, move,
// delete, clear), and Auto switch from talk (minimum shot length, no flapping, wide on crosstalk,
// variety on a monologue). The export reads the same rules: backend export-multicam.check.ts.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const A = await import('../angles.ts');
const D = await import('../doc.ts');
const P = await import('../anchor.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); };

const cam = (id) => ({ trackId: id, url: '', format: 'video/mp4', duration: 60 });
const ANN = 'a'.repeat(24); const BOB = 'b'.repeat(24); const ROOM = 'c'.repeat(24);
const A1 = '1'.repeat(24); const A2 = '2'.repeat(24); const B1 = '3'.repeat(24); const W = '4'.repeat(24);
const ann = { id: ANN, name: 'Ann', video: { ...cam(A1), hasAudio: true }, angles: [cam(A2)] };
const bob = { id: BOB, name: 'Bob', video: cam(B1), audio: cam('9'.repeat(24)) };
const room = { id: ROOM, name: 'Room', video: cam(W) };
const base = { v: 1, format: 'landscape', clips: [{ id: 'c1', start: 0, end: 60 }], people: {}, layouts: [{ id: 'l', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: {}, audio: { loudness: '-16' } };
const people = [ann, bob, room];
const angles = A.anglesOf(people, base);

t('angles: every camera of everyone shown, main first, numbered 1-9', angles.map((a) => `${a.key}:${a.label}`).join(',') === '1:Ann 1,2:Ann 2,3:Bob,4:Room', angles.map((a) => a.label));
t('a person with a picture and no voice is the wide camera', angles.filter((a) => a.wide).map((a) => a.name).join() === 'Room');
t('a hidden person has no angles', A.anglesOf(people, { people: { [ANN]: { hidden: true } } }).every((a) => a.personId !== ANN));
t('multicam: two cameras for one person, or a room camera beside people', A.isMulticam({ people: [ann] }) && A.isMulticam({ people: [bob, room] }) && !A.isMulticam({ people: [bob, { ...bob, id: 'x' }] }));
t('an edit without switches: nobody alone, everyone on their main camera', !A.shotIn(people, base, 10).solo && A.shotIn(people, base, 10).cams.size === 0);

const cut1 = A.cutTo(base, 10, A2);
const cut2 = A.cutTo(cut1, 20, A.EVERYONE);
const cut3 = A.cutTo(cut2, 30, B1);
const at = (d, s) => { const sh = A.shotIn(people, d, s); return `${sh.solo ? sh.solo[0] : '-'}${sh.cams.get(ANN) === A2 ? '2' : ''}`; };
t('a cut shows that camera alone from its moment; Everyone back to the layout keeping the camera', [5, 10, 15, 25, 35].map((s) => at(cut3, s)).join(' ') === '- a2 a2 -2 b2', [5, 10, 15, 25, 35].map((s) => at(cut3, s)));
t('shown layout: solo of the switched person, else the layout row', A.shownLayout(base.layouts[0], A.shotIn(people, cut3, 12)).kind === 'solo' && A.shownLayout(base.layouts[0], A.shotIn(people, cut3, 25)).kind === 'grid');
t('cutting to the same camera again changes nothing (no repeated switch)', A.cutTo(cut3, 15, A2) === null);
t('a leading switch to the layout is dropped (it is the default)', A.cutTo(base, 5, A.EVERYONE) === null);
t('one switch per moment: cutting at the same moment replaces it', A.cutTo(cut1, 10, B1).angles.length === 1 && A.cutTo(cut1, 10, B1).angles[0].cam === B1);
const sw = A.switchAt(cut3, 25, W);
t('switch: the shot under the playhead changes camera, no new cut', sw.angles.length === 3 && sw.angles[1].cam === W && sw.angles[1].at === 20);
t('switch before any switch puts one at the start of the take', A.switchAt(base, 7, B1).angles[0].at === 0);
const id2 = cut3.angles[1].id;
const moved = A.moveAngle(cut3, id2, 5, 0, 60);
t('moving a switch is held between its neighbours (a roll edit)', moved.angles[1].at === 10.2 && A.moveAngle(cut3, id2, 25, 0, 60).angles[1].at === 25);
const gone = A.removeAngle(cut3, id2);
t('deleting a switch: the shot before runs on (and joins with an identical one)', gone.angles.length === 2 && at(gone, 25) === 'a2');
t('clear removes the switches of one stretch; empty leaves no angles key', !('angles' in A.clearAngles(cut3, 0, 60)) && A.clearAngles(cut3, 15, 60).angles.length === 1);
const secs = A.angleSections(cut3, 0, 60);
t('sections: the shot before the first switch, then one per switch', secs.map((s) => `${s.id === null ? 'x' : 's'}${s.start}-${s.end}`).join(' ') === 'x0-10 s10-20 s20-30 s30-60', secs);

// Through cuts, reorder and speed: the switch stays on its SOURCE moment.
const edited = { ...cut3, clips: [{ id: 'k2', start: 25, end: 40 }, { id: 'k1', start: 5, end: 15, speed: 2 }] };
const pieceAt = (s) => P.pieces(edited, s.start, s.end).map((p) => `${+p.from.toFixed(2)}-${+p.to.toFixed(2)}`).join('/');
const es = A.angleSections(edited, 0, 60);
t('through a reorder and 2x: each shot is seen where its moments play', es.map(pieceAt).join(' ') === '15-17.5 17.5-20 0-5 5-15', es.map(pieceAt));
t('the preview reads the shot from the moment the playhead shows', (() => { const s = D.editedToSource(edited, 18); return s === 11 && A.shotIn(people, edited, s).solo === ANN; })());

// Auto switch from talk.
const talks = [
  { person: ANN, start: 1, end: 9, words: 24 }, { person: BOB, start: 10, end: 19, words: 27 },
  { person: ANN, start: 19.2, end: 19.6, words: 1 },
  { person: BOB, start: 20, end: 24, words: 12 }, { person: ANN, start: 24.2, end: 25, words: 2 }, { person: BOB, start: 25.2, end: 26, words: 2 }, { person: ANN, start: 26.2, end: 27, words: 3 },
  { person: ANN, start: 30, end: 40, words: 30 }, { person: BOB, start: 32, end: 38, words: 18 },
];
const auto = A.autoAngles(talks, angles, 60, { minShot: 2.5 });
const S = (list) => list.map((a) => `${a.cam === A.EVERYONE ? '*' : a.cam === W ? 'W' : a.cam === A1 ? 'A1' : a.cam === A2 ? 'A2' : 'B'}@${a.at}`).join(' ');
const gaps = auto.slice(1).map((a, i) => a.at - auto[i].at);
t('auto: the speaker\'s camera, a moment before their first word', S(auto).startsWith('A1@0 B@9.75'), S(auto));
t('auto: no shot shorter than the minimum (no flapping)', gaps.every((g) => g >= 2.5 - 1e-9), gaps);
t('auto: a one-word interjection does not take the picture', !auto.some((a) => a.at > 19 && a.at < 20 && (a.cam === A1 || a.cam === A2)));
t('auto: people talking over each other go to the wide camera', auto.some((a) => a.cam === W && a.at >= 29 && a.at <= 32), S(auto));
const mono = A.autoAngles([0, 6, 12, 18, 24, 30].map((s) => ({ person: ANN, start: s + 0.5, end: s + 5, words: 14 })), angles, 36, { vary: 10 });
t('auto: a long monologue changes angle at a phrase start every 10 s or more', S(mono) === 'A1@0 A2@12.25 W@24.25', S(mono));
t('auto: without a wide camera, crosstalk goes back to the layout', A.autoAngles(talks, A.anglesOf([ann, bob], base), 60).some((a) => a.cam === A.EVERYONE));
t('auto: nobody heard gives nothing', A.autoAngles([], angles, 60) === null);
const twice = A.withAngles(base, auto);
t('auto result is a plain list the server keeps as is', JSON.stringify(A.tidyAngles(twice.angles)) === JSON.stringify(twice.angles));

console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
