// Run: node --experimental-strip-types lib/edit/__checks__/text-edit.check.mjs
// Advanced text editing (lib/edit/textFind.ts, textMove.ts): find with Match
// case and Whole words, replace as word fixes, remove all matches as one
// change, moving words (split at the selection edges, move, ripple) with
// speed, reverse, freeze frames and added sources, cut and paste, undo, and
// a text selection agreeing with the timeline.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const X = await import('../text.ts');
const F = await import('../textFind.ts');
const M = await import('../textMove.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const doc = (clips) => ({ v: 1, format: 'landscape', clips: clips.map((c, i) => (Array.isArray(c) ? { id: `k${i}`, start: c[0], end: c[1] } : { id: `k${i}`, ...c })), people: {}, layouts: [], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' } });
const shape = (d) => d.clips.map((c) => `${c.start}-${c.end}${c.speed ? `@${c.speed}` : ''}${c.reverse ? 'r' : ''}${c.hold ? `h${c.hold}` : ''}`).join(' ');
const W = (list) => list.map(([start, end, text]) => ({ start, end, text }));
const textOf = (words, d) => { const m = X.mapWords(words, d); return words.map((w, i) => [m.edited[i], w.text]).filter(([e]) => !Number.isNaN(e)).sort((a, b) => a[0] - b[0]).map(([, x]) => x).join(' '); };

// --- find
const SAY = W([[0, 0.3, 'You'], [0.4, 0.7, 'know,'], [0.8, 1, 'the'], [1.1, 1.5, 'PubSub'], [1.6, 1.8, 'you,'], [1.9, 2.2, 'know?'], [2.3, 2.6, '—'], [2.7, 3, 'pub'], [3.1, 3.4, 'Don’t'], [3.5, 3.9, 'you'], [4, 4.3, 'knowing.']]);
const IX = F.buildFindIndex(SAY);
const ranges = (list) => list.map((m) => `${m.from}-${m.to}`).join(' ');
t('a phrase matches across punctuation, any case', ranges(F.findAll(IX, 'you know')) === '0-1 4-5 9-10');
t('match case leaves out other cases', ranges(F.findAll(IX, 'you know', { matchCase: true })) === '4-5 9-10');
t('whole words leaves out a match inside a word', ranges(F.findAll(IX, 'you know', { wholeWord: true })) === '0-1 4-5');
t('a part of a word matches without whole words', ranges(F.findAll(IX, 'pub')) === '3-3 7-7' && ranges(F.findAll(IX, 'pub', { wholeWord: true })) === '7-7');
t('a word with no letters between does not break a phrase', ranges(F.findAll(IX, 'know pub')) === '5-7');
t('curly and straight apostrophes match', ranges(F.findAll(IX, "don't")) === '8-8');
t('an empty query finds nothing', F.findAll(IX, '  , ').length === 0);
t('the first match from a word', F.firstFrom(F.findAll(IX, 'you know'), 3) === 1 && F.firstFrom(F.findAll(IX, 'you know'), 10) === 2 && F.firstFrom([], 0) === -1);

// --- replace (word fixes: { i, from, to })
const fix = (q, rep, o) => F.replaceChanges(SAY, IX, F.findAll(IX, q, o), rep);
let r = fix('you know', 'ya know');
t('replace keeps each word its own punctuation', r.changes.map((c) => `${c.i}:${c.to}`).join(' ') === '0:ya 4:ya, 9:ya', JSON.stringify(r.changes));
t('replace sends the shown text as `from`', r.changes[1].from === 'you,');
r = fix('pub', 'Pub', { wholeWord: false });
t('replace inside a word changes only the matched letters', r.changes.map((c) => `${c.i}:${c.to}`).join(' ') === '7:Pub', JSON.stringify(r.changes));
r = fix('pubsub', 'pub sub');
t('more typed words than found: extras go with the last word', r.changes.length === 1 && r.changes[0].to === 'pub sub');
r = fix('you know', 'y’know');
t('fewer typed words than found: skipped, with a reason', r.changes.length === 0 && r.skipped === 3 && /at least 2/.test(r.why));
t('nothing typed: skipped', fix('the', '  ').skipped === 1);
t('a word over 60 characters is refused', fix('the', 'x'.repeat(61)).skipped === 1);
t('one match (Replace) gives the fixes for that match only', F.replaceChanges(SAY, IX, [F.findAll(IX, 'you know')[1]], 'ya know').changes.length === 1);

// --- remove all matches: one document change, the same cuts as deleting by hand
const WORDS = W([[1, 1.4, 'So,'], [1.8, 2.2, 'you'], [2.3, 2.6, 'know,'], [3, 3.5, 'it'], [3.6, 4, 'works,'], [4.5, 4.8, 'you'], [4.9, 5.2, 'know.'], [6, 6.4, 'Really.']]);
const WHOLE = doc([[0, 8]]);
const O = { duration: 8 };
const yk = F.findAll(F.buildFindIndex(WORDS), 'you know');
const all = F.removeMatches(WHOLE, WORDS, yk, O);
const byHand = X.deleteWords(X.deleteWords(WHOLE, WORDS, 1, 2, O), WORDS, 5, 6, O);
t('remove all: every match cut in one change', all && all.places === 2 && shape(all.doc) === shape(byHand), all && shape(all.doc));
t('remove all: matches already cut are passed over', F.removeMatches(all.doc, WORDS, yk, O) === null);
t('remove all: the matches read as cut', yk.every((m) => F.isOut(X.mapWords(WORDS, all.doc), m)));
t('remove all: one undo step gives back the edit exactly (the old document is unchanged)', shape(WHOLE) === '0-8');

// --- move words
// Three sentences: A (0-2), B (3-5), C (6-8) in a 9 s take.
const S3 = W([[0.2, 0.8, 'Alpha'], [1, 1.8, 'one.'], [3.2, 3.8, 'Bravo'], [4, 4.8, 'two.'], [6.2, 6.8, 'Charlie'], [7, 7.8, 'three.']]);
const O9 = { duration: 9 };
const W9 = doc([[0, 9]]);
let mv = M.moveWords(W9, S3, 4, 5, 2, O9);
t('move C before B: clips split at the selection edges and reordered', mv.ok && shape(mv.doc) === '0-2.5 5.5-9 2.5-5.5', mv.ok ? shape(mv.doc) : mv.message);
t('the text now plays C before B', mv.ok && textOf(S3, mv.doc) === 'Alpha one. Charlie three. Bravo two.');
t('the edit is as long as before (ripple both ways)', mv.ok && near(D.totalLength(mv.doc), 9));
t('the first piece keeps its clip id', mv.ok && mv.doc.clips[0].id === 'k0');
const back = M.moveWords(mv.doc, S3, 4, 5, 6, O9);
t('moving it back gives one whole clip again', back.ok && shape(back.doc) === '0-9', back.ok ? shape(back.doc) : back.message);
mv = M.moveWords(W9, S3, 0, 1, 6, O9);
t('move to the end (after the last word)', mv.ok && textOf(S3, mv.doc) === 'Bravo two. Charlie three. Alpha one.', mv.ok ? shape(mv.doc) : mv.message);
t('dropping inside or right after the selection does nothing', !M.moveWords(W9, S3, 2, 3, 3, O9).ok && !M.moveWords(W9, S3, 2, 3, 4, O9).ok);
t('dropping right before the selection: already plays there', !M.moveWords(W9, S3, 2, 3, 2, O9).ok);
t('moving cut words is refused', !M.moveWords(X.deleteWords(W9, S3, 2, 3, O9), S3, 2, 3, 0, O9).ok);
t('the source document is not changed by a move (undo is the old document)', shape(W9) === '0-9');

// with speed and a freeze frame
const SPD = doc([{ start: 0, end: 5, speed: 2, audio: { fadeIn: 0.5, fadeOut: 0.5 } }, { start: 2.5, end: 2.5, hold: 2 }, [5, 9]]);
mv = M.moveWords(SPD, S3, 4, 5, 2, O9);
t('speed: the pieces keep their speed', mv.ok && shape(mv.doc) === '0-2.5@2 5.5-9 2.5-5@2 2.5-2.5h2 5-5.5', mv.ok ? shape(mv.doc) : mv.message);
t('speed: fade in stays on the piece that starts the clip, fade out on its end', mv.ok && mv.doc.clips[0].audio?.fadeIn === 0.5 && mv.doc.clips[0].audio?.fadeOut === undefined && mv.doc.clips[2].audio?.fadeOut === 0.5 && mv.doc.clips[2].audio?.fadeIn === undefined);
t('speed: the edit is as long as before', mv.ok && near(D.totalLength(mv.doc), D.totalLength(SPD)));
t('freeze frames stay where they are', mv.ok && mv.doc.clips.filter((c) => c.hold).length === 1);
// reversed clip: the moved piece plays backwards too
const REV = doc([[0, 3], { start: 3, end: 9, reverse: true }]);
mv = M.moveWords(REV, S3, 4, 5, 0, O9);
t('reverse: the moved piece stays reversed', mv.ok && mv.doc.clips[0].reverse === true && near(mv.doc.clips[0].start, 5.5), mv.ok ? shape(mv.doc) : mv.message);

// multi-source: words on the source axis of an added source move into the take
const STR = D.SOURCE_STRIDE;
const MS_WORDS = [...S3, ...W([[STR + 0.5, STR + 1.5, 'Delta'], [STR + 2, STR + 3, 'four.']])];
const MS = { ...doc([[0, 9], [STR, STR + 4]]), sources: [{ id: 'r2', at: STR, dur: 4 }] };
mv = M.moveWords(MS, MS_WORDS, 6, 7, 2, O9);
t('multi-source: an added source\'s words move into the take', mv.ok && textOf(MS_WORDS, mv.doc) === 'Alpha one. Delta four. Bravo two. Charlie three.', mv.ok ? shape(mv.doc) : mv.message);
mv = M.moveWords(MS, MS_WORDS, 0, 1, 7, O9);
t('multi-source: take words move into an added source', mv.ok && textOf(MS_WORDS, mv.doc) === 'Bravo two. Charlie three. Delta Alpha one. four.', mv.ok ? shape(mv.doc) : mv.message);

// cut and paste
const cw = M.cutWords(W9, S3, 0, 1, O9);
t('cut: the words leave the edit with their lead-in', cw.ok && shape(cw.doc) === '2.5-9', cw.ok ? shape(cw.doc) : cw.message);
const pw = cw.ok && M.pasteWords(cw.doc, cw.held, S3, 4);
t('paste: they play before the target word', pw && pw.ok && textOf(S3, pw.doc) === 'Bravo two. Alpha one. Charlie three.', pw && (pw.ok ? shape(pw.doc) : pw.message));
t('paste after the words came back is refused', cw.ok && !M.pasteWords(W9, cw.held, S3, 4).ok);

// --- selection agrees with the timeline
mv = M.moveWords(W9, S3, 4, 5, 2, O9);
t('words to edited ranges: one place', JSON.stringify(M.wordRanges(W9, S3, 2, 3)) === '[{"from":3.2,"to":4.8}]');
t('words to edited ranges: moved words play in two places', M.wordRanges(mv.doc, S3, 3, 4).length === 2);
t('words to edited ranges: at 2x the range is half as long', near(M.wordRanges(doc([{ start: 0, end: 9, speed: 2 }]), S3, 2, 3)[0].to - M.wordRanges(doc([{ start: 0, end: 9, speed: 2 }]), S3, 2, 3)[0].from, 0.8));
const back2 = M.wordRanges(W9, S3, 2, 3)[0];
t('a timeline range back to the same words', JSON.stringify(M.wordsInRange(W9, S3, back2.from, back2.to)) === '{"from":2,"to":3}');
t('a timeline range over moved clips finds the words it plays', JSON.stringify(M.wordsInRange(mv.doc, S3, 2.5, 5.5)) === '{"from":4,"to":5}');
t('play jumps: none in take order, even with cuts', M.playJumps(S3, W9).size === 0 && M.playJumps(S3, X.deleteWords(W9, S3, 2, 3, O9)).size === 0);
t('play jumps: marked where a moved sentence starts and where the take resumes', [...M.playJumps(S3, mv.doc).keys()].join(',') === '2,4');

// --- keyboard selection by sentence
t('sentence step forward and back', M.sentenceStep(S3, 0, 1) === 1 && M.sentenceStep(S3, 1, 1) === 3 && M.sentenceStep(S3, 3, -1) === 2 && M.sentenceStep(S3, 2, -1) === 0);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
