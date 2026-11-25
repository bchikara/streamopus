// Run: node --experimental-strip-types lib/edit/__checks__/turn-move.check.mjs
// Moving a whole paragraph (lib/edit/turnMove.ts): drag by the grip (drop
// between paragraphs), the keyboard step by play order (up and down, again and
// again), refusals, one change per move (one undo step), and across sources.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const D = await import('../doc.ts');
const X = await import('../text.ts');
const S = await import('../textSearch.ts');
const T = await import('../turnMove.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const doc = (clips) => ({ v: 1, format: 'landscape', clips: clips.map((c, i) => ({ id: `k${i}`, start: c[0], end: c[1] })), people: {}, layouts: [], overlays: [], sounds: [], captions: { on: false, style: 'default' }, audio: { loudness: '-16' } });
const W = (list) => list.map(([start, end, text, speaker]) => ({ start, end, text, speaker }));
const textOf = (words, d) => { const m = X.mapWords(words, d); return words.map((w, i) => [m.edited[i], w.text]).filter(([e]) => !Number.isNaN(e)).sort((a, b) => a[0] - b[0]).map(([, x]) => x).join(' '); };

// Three paragraphs: Ann (0-2), Ben (3-5), Ann again (6-8), in a 9 s take.
const WORDS = W([[0.2, 0.8, 'Alpha', 'a'], [1, 1.8, 'one.', 'a'], [3.2, 3.8, 'Bravo', 'b'], [4, 4.8, 'two.', 'b'], [6.2, 6.8, 'Charlie', 'a'], [7, 7.8, 'three.', 'a']]);
const TURNS = S.toTurns(WORDS);
const O = { duration: 9 };
const W9 = doc([[0, 9]]);
t('three paragraphs by speaker', TURNS.length === 3 && TURNS[1].from === 2 && TURNS[1].to === 3);

// Drag: paragraph 2 dropped before paragraph 0.
let r = T.moveTurn(W9, WORDS, TURNS, 2, 0, O);
t('drag the last paragraph to the top: its media plays first', r.ok && textOf(WORDS, r.doc) === 'Charlie three. Alpha one. Bravo two.', r.ok ? '' : r.message);
t('the edit is as long as before', r.ok && near(D.totalLength(r.doc), 9));
t('named as one paragraph move (one undo step)', r.ok && /^Moved a paragraph/.test(r.label), r.label);
t('the old document is untouched', W9.clips.length === 1 && W9.clips[0].end === 9);
r = T.moveTurn(W9, WORDS, TURNS, 0, 3, O);
t('drop after the last paragraph', r.ok && textOf(WORDS, r.doc) === 'Bravo two. Charlie three. Alpha one.', r.ok ? '' : r.message);
t('dropping just above or below itself is the same spot', T.sameSpot(1, 1) && T.sameSpot(1, 2) && !T.sameSpot(1, 0) && !T.sameSpot(1, 3));
t('a drop where it already plays is refused', !T.moveTurn(W9, WORDS, TURNS, 1, 1, O).ok && !T.moveTurn(W9, WORDS, TURNS, 1, 2, O).ok);
t('a drop outside the paragraphs is refused', !T.moveTurn(W9, WORDS, TURNS, 1, 9, O).ok && !T.moveTurn(W9, WORDS, TURNS, 7, 0, O).ok);
t('turn targets: first word, or the word count after the last', T.turnTarget(TURNS, WORDS, 1) === 2 && T.turnTarget(TURNS, WORDS, 3) === WORDS.length);

// Keyboard: steps go by play order.
r = T.stepTurn(W9, WORDS, TURNS, 1, -1, O);
t('Alt+Shift+Up: the middle paragraph plays before the first', r.ok && textOf(WORDS, r.doc) === 'Bravo two. Alpha one. Charlie three.', r.ok ? '' : r.message);
t('Up again: it already plays first', r.ok && !T.stepTurn(r.doc, WORDS, TURNS, 1, -1, O).ok);
const down = r.ok && T.stepTurn(r.doc, WORDS, TURNS, 1, 1, O);
t('Alt+Shift+Down: back where it was', down && down.ok && textOf(WORDS, down.doc) === 'Alpha one. Bravo two. Charlie three.', down && (down.ok ? '' : down.message));
t('up then down: one clip again, as long as before', down && down.ok && down.doc.clips.length === 1 && near(D.totalLength(down.doc), 9), down && down.ok ? JSON.stringify(down.doc.clips) : '');
const d2 = down && down.ok && T.stepTurn(down.doc, WORDS, TURNS, 1, 1, O);
t('Down again: it plays after the last', d2 && d2.ok && textOf(WORDS, d2.doc) === 'Alpha one. Charlie three. Bravo two.', d2 && (d2.ok ? '' : d2.message));
t('Down once more: already last', d2 && d2.ok && !T.stepTurn(d2.doc, WORDS, TURNS, 1, 1, O).ok);
t('play order follows the moves', d2 && d2.ok && T.playOrder(TURNS, X.mapWords(WORDS, d2.doc)).join(',') === '0,2,1');
const cut = X.deleteWords(W9, WORDS, 2, 3, O);
t('a paragraph cut from the edit is refused, with a reason', /Restore/.test(T.stepTurn(cut, WORDS, TURNS, 1, -1, O).message ?? ''));
t('a cut paragraph is left out of the play order', T.playOrder(TURNS, X.mapWords(WORDS, cut)).join(',') === '0,2');
t('a selection that is exactly a paragraph', T.wholeTurn(TURNS, 3, 2) === 1 && T.wholeTurn(TURNS, 2, 2) === -1 && T.wholeTurn(TURNS, 0, 3) === -1);

// Across sources: a paragraph of an added source dragged into the take.
const STR = D.SOURCE_STRIDE;
const MW = [...WORDS, ...W([[STR + 0.5, STR + 1.5, 'Delta', 'c'], [STR + 2, STR + 3, 'four.', 'c']])];
const MS = { ...doc([[0, 9], [STR, STR + 4]]), sources: [{ id: 'r2', at: STR, dur: 4 }] };
const MT = S.toTurns(MW);
r = T.moveTurn(MS, MW, MT, 3, 1, O);
t('across sources: an added source\'s paragraph moves into the take', MT.length === 4 && r.ok && textOf(MW, r.doc) === 'Alpha one. Delta four. Bravo two. Charlie three.', r.ok ? '' : r.message);
r = T.moveTurn(MS, MW, MT, 0, 4, O);
t('across sources: a take paragraph moves after the added source', r.ok && textOf(MW, r.doc) === 'Bravo two. Charlie three. Delta four. Alpha one.', r.ok ? '' : r.message);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
