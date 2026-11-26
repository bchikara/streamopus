// Run: node --experimental-strip-types lib/edit/__checks__/version-compare.check.mjs
// Comparing two edits (lib/edit/compareRanges.ts, compareWords.ts, compareSettings.ts).
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const R = await import('../compareRanges.ts');
const W = await import('../compareWords.ts');
const S = await import('../compareSettings.ts');
const D = await import('../doc.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'clean' }, audio: { loudness: '-16' }, ...more });

// Words: one per second, "w0".."w19"; speaker A for 0-9, B for 10-19.
const words = Array.from({ length: 20 }, (_, i) => ({ start: i, end: i + 0.8, text: `w${i}`, speaker: i < 10 ? 'A' : 'B' }));
const OLD = doc([[0, 20]]);
const NOW = doc([[0, 3], [5, 12], [13, 20]]);

// Word-level cut diff.
const wd = W.diffWords(words, OLD, NOW, 2);
t('cut words are counted', wd.cutWords === 3, String(wd.cutWords));
const cutRuns = wd.paragraphs.flatMap((p) => p.runs.filter((r) => r.mark === 'cut').map((r) => r.text));
t('cut words read as struck runs in take order', cutRuns.join('|') === 'w3 w4|w12', cutRuns.join('|'));
t('one paragraph per speaker with a change', wd.paragraphs.map((p) => p.speaker).join('') === 'AB');
t('long unchanged stretches are shortened to context', wd.paragraphs[0].runs.some((r) => r.mark === 'skip' && r.count > 0) && wd.paragraphs[0].runs[0].mark === 'same');
const back = W.diffWords(words, NOW, OLD, 2);
t('the other way round, the same words are restored', back.restoredWords === 3 && back.cutWords === 0);
t('unchanged edits have no paragraphs', W.diffWords(words, NOW, NOW).paragraphs.length === 0);
const bothCut = W.diffWords(words, doc([[0, 3], [5, 20]]), doc([[0, 3], [6, 20]]), 2);
t('words neither edit plays are left out', !bothCut.paragraphs.some((p) => p.runs.some((r) => r.text.includes('w3'))) && bothCut.cutWords === 1);

// Ranges and the summary line.
const rd = R.compareRanges(OLD, NOW);
t('removed ranges in source time', rd.removed.map((r) => `${r.start}-${r.end}`).join(',') === '3-5,12-13', rd.removed.map((r) => `${r.start}-${r.end}`).join(','));
t('removed ranges know where they played before', rd.removed[1].before[0][0] === 12 && rd.removed[1].after.length === 0);
t('summary line', R.rangeSummary(rd) === '2 cuts, 3.0 s shorter', R.rangeSummary(rd));
t('summary for the same edit', R.rangeSummary(R.compareRanges(NOW, NOW)) === 'No changes to the cut');
t('restored the other way', R.rangeSummary(R.compareRanges(NOW, OLD)) === '2 restored, 3.0 s longer', R.rangeSummary(R.compareRanges(NOW, OLD)));

// Moved-range detection.
const A = doc([[0, 10], [10, 12], [12, 30]]);
const B = { ...A, clips: [A.clips[1], A.clips[0], A.clips[2]] };
const md = R.compareRanges(A, B);
t('a short part moved to the front is the one that moved', md.moved.length === 1 && md.moved[0].start === 10 && md.moved[0].end === 12, JSON.stringify(md.moved.map((m) => [m.start, m.end])));
t('a move is not a cut', md.removed.length === 0 && md.added.length === 0 && R.rangeSummary(md) === '1 moved, same length', R.rangeSummary(md));
t('a moved part knows both places', md.moved[0].before[0][0] === 10 && md.moved[0].after[0][0] === 0);
const split = D.splitAt(doc([[0, 30]]), 10);
t('a split alone moves nothing', R.compareRanges(doc([[0, 30]]), split).moved.length === 0);
const swapped = doc([[20, 30], [0, 20]]);
t('swapping halves moves the shorter one', R.compareRanges(doc([[0, 20], [20, 30]]), swapped).moved.map((m) => `${m.start}-${m.end}`).join() === '20-30');

// Settings change list.
const names = { person: (id) => ({ p1: 'Ana' })[id] ?? 'Someone', source: (id) => ({ r2: 'B-roll' })[id] ?? 'a source' };
const title = { id: 'o1', start: 4, end: 8, layer: { id: 'L', type: 'widget', name: 'Title', props: { kind: 'title', title: 'Welcome' } } };
const music = { id: 's1', src: '/a.mp3', name: 'Intro bed', at: 0, start: 0, end: 10, volume: 0.3, kind: 'music' };
const AFTER = {
  ...OLD, overlays: [title], sounds: [music], sources: [{ id: 'r2', at: 100000, dur: 30 }],
  captions: { on: true, style: 'bold' }, audio: { loudness: '-14', enhance: true },
  people: { p1: { volume: 0.5, camera: { grade: { lift: { h: 0, a: 0.2, l: 0 } } }, voice: { eq: 'warm' } } },
  layouts: [{ id: 'l0', at: 0, kind: 'grid' }, { id: 'l1', at: 6, kind: 'speaker' }], format: 'portrait',
};
const items = S.settingChanges(OLD, AFTER, names);
const texts = items.map((i) => i.text);
const want = ['Added “B-roll”', 'Added title “Welcome”', 'Captions turned on', 'Caption style: Clean subtitle to Bold highlight', 'Clean sound turned on', 'Loudness levelling -16 LUFS to -14 LUFS', 'Added music “Intro bed”', 'Ana quieter (100% to 50%)', 'Ana: studio sound changed (voice EQ, gate, repair or clean-up)', 'Ana\'s camera colour grade changed', 'Shape: landscape to portrait', 'Layout switches to Speaker'];
for (const w of want) t(`change item: ${w}`, texts.includes(w), texts.includes(w) ? '' : texts.join(' | '));
t('items are grouped in order', items.map((i) => i.group).join(',') === [...items].sort((x, y) => S.GROUP_ORDER.indexOf(x.group) - S.GROUP_ORDER.indexOf(y.group)).map((i) => i.group).join(','));
t('a title carries its moment for jumping', items.find((i) => i.key === 'ti+o1')?.at === 4);
t('an unanchored added sound carries its edited place', items.find((i) => i.key === 'snd+s1')?.edited === 0);
t('the same settings in another key order are no change', S.settingChanges({ ...OLD, audio: { enhance: true, loudness: '-16' } }, { ...OLD, audio: { loudness: '-16', enhance: true } }, names).length === 0);
const retitled = { ...AFTER, overlays: [{ ...title, layer: { ...title.layer, props: { kind: 'title', title: 'Hello' } } }] };
t('a changed title says the new words', S.settingChanges(AFTER, retitled, names).some((i) => i.text === 'Title “Welcome” now reads “Hello”'));

// Restore this part: the right clip ops on the current edit.
const restored = R.restorePart(NOW, rd.removed[0], 20);
t('restore part brings the stretch back as one clip again', restored && restored.clips.length === 2 && restored.clips[0].start === 0 && restored.clips[0].end === 12, JSON.stringify(restored?.clips));
t('restore part leaves the other cut alone', restored && D.removedSections(restored, 20).map((r) => `${r.start}-${r.end}`).join() === '12-13');
t('a part not cut now is not restored', R.restorePart(NOW, { start: 0, end: 3 }, 20) === null && !R.cutNow(NOW, { start: 0, end: 3 }, 20));
t('cutNow sees a cut part', R.cutNow(NOW, rd.removed[1], 20));
const moved = doc([[5, 12], [0, 3], [13, 20]]);
const r2 = R.restorePart(moved, { start: 3, end: 5 }, 20);
t('restore part rejoins the clip it was cut from, wherever it plays', r2 && r2.clips.length === 3 && r2.clips[1].start === 0 && r2.clips[1].end === 5, JSON.stringify(r2?.clips));
t('jump target for a cut part is where the cut sits', R.jumpTarget(NOW, 3.5) === 3 && R.jumpTarget(NOW, 6) === 4, `${R.jumpTarget(NOW, 3.5)} ${R.jumpTarget(NOW, 6)}`);
process.exit(fail ? 1 : 0);
