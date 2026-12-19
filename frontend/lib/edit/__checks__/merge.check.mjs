// Run: node --experimental-strip-types lib/edit/__checks__/merge.check.mjs
// Co-editing (collab-coediting phase 1, lib/edit/merge.ts): two people's changes to different parts both survive;
// the same part changed differently keeps the saved one (kept) and is named; caption word lists merge as sets;
// layers merge one by one; undo after a merge only takes back the undone step.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const M = await import('../merge.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const base = { v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 10 }], people: { a: { muted: false } }, layouts: [{ id: 'l0', at: 0, kind: 'solo' }], overlays: [{ id: 'o1', start: 1, end: 2, layer: { t: 'title', text: 'Hi' } }], sounds: [], captions: { on: true, style: 'clean', hidden: [] }, audio: { loudness: '-16' } };
const J = (x) => JSON.stringify(x);

const mineCaps = { ...base, captions: { ...base.captions, hidden: [{ start: 2, end: 2.001 }] } };
const theirsCut = { ...base, clips: [{ id: 'k0', start: 0, end: 4 }, { id: 'k1', start: 6, end: 10 }] };
const m1 = M.merge3(base, theirsCut, mineCaps);
t('different parts: both kept', J(m1.doc.clips) === J(theirsCut.clips) && J(m1.doc.captions.hidden) === J(mineCaps.captions.hidden) && m1.conflicts.length === 0, J(m1));
t('took names the incoming part', m1.took.includes('the captions'));

const mineCut = { ...base, clips: [{ id: 'k0', start: 0, end: 8 }] };
const m2 = M.merge3(base, theirsCut, mineCut);
t('both cut the take: both cuts kept (phase 2, cutMerge)', J(m2.doc.clips.map((c) => [c.start, c.end])) === J([[0, 4], [6, 8]]) && m2.conflicts.length === 0, J(m2.doc.clips));
const formatA = { ...base, format: 'square' }, formatB = { ...base, format: 'portrait' };
t('same part both changed: the saved one is kept and named', (() => { const r = M.merge3(base, formatA, formatB); return r.doc.format === 'square' && J(r.conflicts) === J(['the format']); })());

const a = { ...base, captions: { ...base.captions, hidden: [{ start: 2, end: 2.001 }], splits: [3] } };
const b = { ...base, captions: { ...base.captions, hidden: [{ start: 5, end: 5.001 }], splits: [7] } };
const m3 = M.merge3(base, a, b);
t('caption word lists: both people\'s hidden words and splits stay', m3.doc.captions.hidden.length === 2 && J(m3.doc.captions.splits) === J([3, 7]) && m3.conflicts.length === 0, J(m3.doc.captions));
const lookA = { ...base, captions: { ...base.captions, style: 'bold' } };
const lookB = { ...base, captions: { ...base.captions, style: 'pop' } };
t('caption look both changed: conflict, kept wins', (() => { const r = M.merge3(base, lookA, lookB); return r.doc.captions.style === 'bold' && r.conflicts.includes('the captions'); })());

const addA = { ...base, overlays: [...base.overlays, { id: 'o2', start: 3, end: 4, layer: { t: 'title', text: 'A' } }] };
const editB = { ...base, overlays: [{ ...base.overlays[0], end: 5 }, { id: 'o3', start: 6, end: 7, layer: { t: 'title', text: 'B' } }] };
const m4 = M.merge3(base, addA, editB);
t('layers: one added here, one changed and one added there', J(m4.doc.overlays.map((o) => o.id)) === J(['o1', 'o2', 'o3']) && m4.doc.overlays[0].end === 5 && m4.conflicts.length === 0, J(m4.doc.overlays));
const delA = { ...base, overlays: [] };
t('a layer deleted on one side and untouched on the other goes', M.merge3(base, delA, base).doc.overlays.length === 0 && M.merge3(base, base, delA).doc.overlays.length === 0);

t('nothing changed: same document', J(M.merge3(base, base, base).doc) === J(base));
t('only incoming changed: incoming', M.stable(M.merge3(base, base, mineCaps).doc) === M.stable(mineCaps));
// Undo after a merge: the undone step (before -> after) is taken back from the current doc, others' parts stay.
const after = mineCaps, current = { ...mineCaps, clips: theirsCut.clips };
const undone = M.merge3(after, current, base).doc;
t('undo after a merge keeps the other person\'s cut', J(undone.clips) === J(theirsCut.clips) && J(undone.captions.hidden) === J([]));
t('people merge key by key', (() => { const x = { ...base, people: { a: { muted: true } } }; const y = { ...base, people: { a: { muted: false }, b: { hidden: true } } }; const r = M.merge3(base, x, y); return r.doc.people.a.muted === true && r.doc.people.b.hidden === true; })());
t('optional part added on one side appears', (() => { const x = { ...base, zooms: [{ id: 'z1', start: 1, end: 2, scale: 1.5 }] }; return M.merge3(base, base, x).doc.zooms?.length === 1 && !('zooms' in M.merge3(base, base, base).doc); })());
t('changedKeys / partsText', J(M.changedKeys(base, theirsCut)) === J(['clips']) && M.partsText(['captions', 'clips']) === 'the captions and the cuts');
t('withParts takes mine for the named part', J(M.withParts(theirsCut, mineCut, ['the cuts']).clips) === J(mineCut.clips));
if (fail) { console.log(`${fail} failed`); process.exit(1); }
