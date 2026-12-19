// Run: node --experimental-strip-types lib/edit/__checks__/assist.check.mjs
// "Ask the editor" (lib/edit/assist.ts): the server's answer is read strictly,
// applying the chosen cuts removes exactly the proposed stretches (the edit's
// removed sections equal the proposals), already-cut ones are left alone,
// reordered edits are cut wherever the stretch plays, and the timeline preview
// lands where the stretch plays in the edit.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const A = await import('../assist.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const doc = (clips) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' } });
const removed = (d, dur) => D.removedSections(d, dur).map((r) => [r.start, r.end]);
const cut = (id, ranges) => ({ id, kind: 'cut', title: id, why: '', quote: '', ranges: ranges.map(([start, end]) => ({ start, end })) });

const answer = A.readAnswer({
  runId: 'r1', source: 'ai', command: 'other', dropped: 1,
  proposals: [cut('p1', [[0, 5]]), { id: 'p2', kind: 'clip', title: 'c', why: '', quote: '', start: 10, end: 40 }, { id: 'p3', kind: 'erase', title: 'x' }, { id: 'p4', kind: 'cut', title: 'bad', ranges: [{ start: 5, end: 2 }] }, { id: 'p5', kind: 'clip', title: 'nan', start: Number.NaN, end: 4 }],
});
t('the answer is read strictly: unknown kinds and broken numbers are left out', answer && answer.proposals.map((p) => p.id).join(',') === 'p1,p2' && answer.dropped === 1);
t('a reply that is not an answer is null', A.readAnswer({ proposals: 'x' }) === null && A.readAnswer(null) === null);

const WHOLE = doc([[0, 60]]);
const chosen = [cut('p1', [[0, 5]]), cut('p2', [[10, 12], [20.5, 21.25]]), { id: 'p3', kind: 'clip', title: 'c', why: '', quote: '', start: 30, end: 50 }];
const made = A.applyCuts(WHOLE, chosen);
t('applied cuts equal the proposals', JSON.stringify(removed(made.doc, 60)) === JSON.stringify([[0, 5], [10, 12], [20.5, 21.25]]), JSON.stringify(removed(made.doc, 60)));
t('seconds removed and ids applied', made.seconds === 7.75 && made.applied.join(',') === 'p1,p2');
t('clips and chapters do not change the document', A.applyCuts(WHOLE, [chosen[2]]) === null);
t('a cut that is already out changes nothing', A.applyCuts(made.doc, [cut('p1', [[0, 5]])]) === null);
const again = A.applyCuts(made.doc, [cut('p1', [[0, 5]]), cut('p9', [[40, 41]])]);
t('only the new one counts as applied', again.applied.join(',') === 'p9' && JSON.stringify(removed(again.doc, 60)) === JSON.stringify([[0, 5], [10, 12], [20.5, 21.25], [40, 41]]));

const REORDERED = doc([[30, 60], [0, 30]]);
const r = A.applyCuts(REORDERED, [cut('p1', [[5, 6]]), cut('p2', [[35, 36]])]);
t('a reordered edit is cut wherever the stretch plays', JSON.stringify(removed(r.doc, 60)) === JSON.stringify([[5, 6], [35, 36]]) && r.doc.clips[0].start === 30);
t('the preview lands where the stretch plays now', JSON.stringify(A.editedSpans(REORDERED, [{ start: 5, end: 6 }, { start: 35, end: 36 }])) === JSON.stringify([{ start: 5, end: 6 }, { start: 35, end: 36 }]));
t('a stretch already cut has no preview', A.editedSpans(made.doc, [{ start: 0, end: 5 }]).length === 0);
t('labels', A.lengthLabel(72) === '1 min 12 s' && A.lengthLabel(4.25) === '4.3 s' && A.stepLabel(1) === 'Assistant: a suggested cut' && A.stamp(125) === '2:05');

if (fail) { console.log(`${fail} failed`); process.exit(1); }
console.log('all assist checks passed');
