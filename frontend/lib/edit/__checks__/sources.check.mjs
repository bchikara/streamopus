// Run: node --experimental-strip-types lib/edit/__checks__/sources.check.mjs
// Clips from other takes and files of the show: adding a source at the
// playhead (insert, ripple) or at the end, replacing a clip, each source on its
// own slot of the source axis, trims held inside their own source, cuts and
// restore per source, and transcript cuts that never reach between sources.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const S = await import('../sources.ts');
const X = await import('../text.ts');
const P = await import('../playback.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const doc = (clips, more = {}) => ({ v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `k${i}`, start, end })), people: {}, layouts: [{ id: 'l0', at: 0, kind: 'grid' }], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' }, ...more });
const shape = (d) => d.clips.map((c) => `${c.start}-${c.end}`).join(' ');
const STRIDE = D.SOURCE_STRIDE;
const B = 'b'.repeat(24);
const C = 'c'.repeat(24);
const TAKE = 60;

// A 60 s take, kept 0-20 and 30-60 (50 s), plus a 12 s file B.
const base = doc([[0, 20], [30, 60]]);
const atHead = S.addSource(base, B, 12, { edited: 10 });
t('add at the playhead splits the clip there and inserts the source', atHead && shape(atHead.doc) === `0-10 ${STRIDE}-${STRIDE + 12} 10-20 30-60`, atHead && shape(atHead.doc));
t('it gets the first slot and its length', JSON.stringify(atHead.doc.sources) === JSON.stringify([{ id: B, at: STRIDE, dur: 12 }]));
t('everything after it moves on (ripple)', D.totalLength(atHead.doc) === 62 && atHead.at === 10 && atHead.seconds === 12);
t('a new source starts in its own grid', atHead.doc.layouts.some((l) => l.at === STRIDE && l.kind === 'grid'));
t('nothing of the take is lost', shape(D.deleteRange(atHead.doc, 10, 22)) === '0-10 10-20 30-60');
const near = S.addSource(base, B, 12, { edited: 19.95 });
t('near the end of a clip it goes after the clip, no sliver', near && shape(near.doc) === `0-20 ${STRIDE}-${STRIDE + 12} 30-60`);
const end = S.addSource(base, B, 12, 'end');
t('add to the end appends', end && shape(end.doc) === `0-20 30-60 ${STRIDE}-${STRIDE + 12}` && end.at === 50);
t('adding it again adds nothing (each moment plays once)', S.addSource(end.doc, B, 12, 'end') === null);
const cutB = D.deleteRange(end.doc, 52, 55);
const again = S.addSource(cutB, B, 12, { edited: 0 });
t('adding it again adds only what is not used', again && shape(again.doc).startsWith(`${STRIDE + 2}-${STRIDE + 5} 0-20`) && again.doc.sources.length === 1, again && shape(again.doc));
const two = S.addSource(end.doc, C, 5, { edited: 0 });
t('a second source gets the next slot', two && two.doc.sources[1].at === 2 * STRIDE && shape(two.doc).startsWith(`${2 * STRIDE}-${2 * STRIDE + 5} 0-20`));
t('at the index of a drop', shape(S.addSourceAtIndex(base, C, 5, 1).doc) === `0-20 ${STRIDE}-${STRIDE + 5} 30-60`);

// Replace.
const rep = S.replaceClip(base, 'k0', B, 12);
t('replace keeps the place; a shorter source is used whole and the rest closes up', rep && shape(rep.doc) === `${STRIDE}-${STRIDE + 12} 30-60` && rep.shorter && rep.doc.clips[0].id === 'k0');
const rep2 = S.replaceClip(base, 'k0', C, 100);
t('a longer source is cut to the clip’s length', rep2 && shape(rep2.doc) === `${STRIDE}-${STRIDE + 20} 30-60` && !rep2.shorter);
t('replacing a clip with its own source does nothing', S.replaceClip(end.doc, end.doc.clips[2].id, B, 12) === null);
t('replace with what is left of a source used elsewhere', shape(S.replaceClip(cutB, 'k0', B, 12).doc).startsWith(`${STRIDE + 2}-${STRIDE + 5} 30-60`));

// The usual rules, per source.
const mixed = end.doc;
const bClip = mixed.clips[2];
t('a clip of an added source trims only inside it', JSON.stringify(D.trimBounds(mixed, bClip.id, 'start', TAKE)) === JSON.stringify({ min: STRIDE, max: STRIDE + 11.95 }) && D.trimBounds(mixed, bClip.id, 'end', TAKE).max === STRIDE + 12);
const trimmed = D.trimClip(mixed, bClip.id, 'start', STRIDE + 3, TAKE);
t('removed parts are listed per source, and can come back', JSON.stringify(D.removedSections(trimmed, TAKE).map((r) => [r.start, r.end])) === JSON.stringify([[20, 30], [STRIDE, STRIDE + 3]]));
t('bringing a part back stays in its source', shape(D.restoreSection(trimmed, STRIDE, STRIDE + 3)) === shape(mixed));
t('an added source with no clip left is not part of the edit', D.removedSections(doc([[0, 60]], { sources: [{ id: B, at: STRIDE, dur: 12 }] }), TAKE).length === 0);
t('the take’s end is known when callers pass a number past the first slot', D.rangesOf(mixed, 10 * STRIDE)[0].end === 60);
t('a source change is always a jump for the player', P.nextJump(mixed, 1)?.to === STRIDE && P.nextJump(doc([[0, STRIDE]]), 0) === null);
t('source time of an added source maps to its own time', JSON.stringify(S.localOf(mixed, TAKE, STRIDE + 4.5)) === JSON.stringify({ id: B, t: 4.5 }) && S.localOf(mixed, TAKE, 7).id === null);
t('which source a clip plays', S.clipSource(mixed, bClip) === B && S.clipSource(mixed, mixed.clips[0]) === null);

// Transcript cuts per source: the gap between sources is no take at all.
t('transcript cuts never span the space between sources', JSON.stringify(X.cutsOf(trimmed, TAKE)) === JSON.stringify([{ start: 20, end: 30 }, { start: STRIDE, end: STRIDE + 3 }]));
const words = [{ start: 18, end: 19.5, text: 'end' }, { start: STRIDE + 0.5, end: STRIDE + 1, text: 'hello' }, { start: STRIDE + 1.2, end: STRIDE + 2, text: 'there' }];
const del = X.deleteWords(mixed, words, 1, 1, { duration: TAKE });
t('deleting a word of an added source cuts only that source', del && del.clips.length === 4 && del.clips.slice(0, 2).every((c, i) => c.start === mixed.clips[i].start && c.end === mixed.clips[i].end), del && shape(del));
const back = del && X.restoreWords(del, words, 1, 1, { duration: TAKE });
t('and it comes back', back && D.totalLength(back) === D.totalLength(mixed), back && shape(back));

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall passed');
