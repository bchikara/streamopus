// Standalone check for the studio whiteboard (tracker web-whiteboard).
//
//   run (from backend/):  npx tsx src/utils/__checks__/whiteboard.check.ts
//
// Asserts: ops are cleaned (ids, colours, numbers clamped to the page, text bounded, `restore` and `by` never
// taken from a client); the server log orders ops with consecutive seqs, drops no-ops, keeps a bounded tail and
// answers "since" or asks for the snapshot; two people's strokes interleave in arrival order and both survive;
// undo and redo are per person (Bob's undo never takes back Alice's stroke), skip steps someone else already
// erased, a new change empties redo, clear is undoable by the host; the eraser hits ink (not the empty inside of a
// rectangle), lines, ellipses, text and notes; permissions: host and producers draw and run the board, a guest
// only once allowed, only the host clears, nobody sends `restore`. Needs nothing running.

import {
  applyOp, emptyState, hitItem, itemsAt, mayDraw, mayOp, mayRun, pageOf, sanitizeOps, wrapLines, wrapRows,
  MAX_LOG, MAX_OPS_PER_BATCH, MAX_POINTS_PER_OP, PAGE_H, PAGE_W,
  type BoardOp, type BoardState, type Item,
} from '../whiteboardDoc';
import { commit, historyOf, inverseOf, redo, since, undo } from '../whiteboardLog';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const pen = (id: string, pts: number[]): unknown => ({ t: 'add', p: 'p1', item: { id, k: 'pen', c: '#000000', w: 4, pts } });

// Cleaning
const clean = sanitizeOps([
  pen('s1', [-50, 20, 99999, 2000, 10]),
  { t: 'add', p: 'p1', item: { id: 's2', k: 'pen', c: 'red', w: 4, pts: [1, 1] } },
  { t: 'add', p: 'p1', item: { id: 'bad id!', k: 'pen', c: '#000000', pts: [1, 1] } },
  { t: 'restore', p: 'p1', items: [], at: [] },
  { t: 'add', p: 'p1', item: { id: 't1', k: 'text', c: '#FFFFFF', x: 10, y: 10, s: 999, text: 'Hi\u0007 there' } },
  { t: 'add', p: 'p1', item: { id: 't2', k: 'text', c: '#FFFFFF', x: 10, y: 10, text: '   ' } },
  { t: 'nope' },
], A);
t('only well-formed ops survive', clean.length === 2, JSON.stringify(clean.map((o) => o.t)));
const s1 = clean[0] as Extract<BoardOp, { t: 'add' }>;
t('points clamped to the page and odd tail dropped', JSON.stringify((s1.item as { pts: number[] }).pts) === JSON.stringify([0, 20, PAGE_W, PAGE_H]));
t('author comes from the server, not the client', s1.item.by === A);
const t1 = (clean[1] as Extract<BoardOp, { t: 'add' }>).item as Extract<Item, { k: 'text' }>;
t('text size capped and control characters removed', t1.s === 160 && t1.text === 'Hi there');
t('batch capped', sanitizeOps(Array.from({ length: 99 }, (_, i) => pen(`x${i}`, [1, 1])), A).length === MAX_OPS_PER_BATCH);
const long = sanitizeOps([{ t: 'pts', p: 'p1', id: 's1', pts: Array.from({ length: 2000 }, () => 5) }], A)[0] as Extract<BoardOp, { t: 'pts' }>;
t('points per op capped', long.pts.length === MAX_POINTS_PER_OP * 2);
t('drawer needs a real user id', sanitizeOps([{ t: 'drawer', user: 'x', on: true }], A).length === 0 && sanitizeOps([{ t: 'drawer', user: B, on: true }], A).length === 1);

// Ordering and merging
const run = (state: BoardState, by: string, raw: unknown[]): BoardState => sanitizeOps(raw, by).reduce((s, op, i) => commit(s, by, `${by[0]}${s.seq}-${i}`, op)?.state ?? s, state);
let st = emptyState();
st = run(st, A, [pen('a1', [10, 10, 20, 20])]);
st = run(st, B, [pen('b1', [100, 100])]);
st = run(st, A, [{ t: 'pts', p: 'p1', id: 'a1', pts: [30, 30] }]);
st = run(st, B, [{ t: 'pts', p: 'p1', id: 'b1', pts: [110, 110] }]);
t('seqs are consecutive in arrival order', JSON.stringify(st.log.map((e) => e.seq)) === '[1,2,3,4]' && st.seq === 4);
const p1 = pageOf(st.doc);
t('interleaved strokes both complete', JSON.stringify(p1?.items.map((x) => (x as { pts: number[] }).pts)) === JSON.stringify([[10, 10, 20, 20, 30, 30], [100, 100, 110, 110]]));
const replay = st.log.reduce((d, e) => applyOp(d, e.op), emptyState().doc);
t('replaying the log gives the same board', JSON.stringify(replay) === JSON.stringify(st.doc));
t('a no-op is not logged', commit(st, A, 'n', { t: 'del', p: 'p1', ids: ['missing'] }) === null);
t('an op on a missing page changes nothing', applyOp(st.doc, { t: 'add', p: 'zz', item: { id: 'q', by: A, k: 'pen', c: '#000000', w: 2, pts: [1, 1] } }) === st.doc);
t('since: just the missed entries', JSON.stringify(since(st, 2)?.map((e) => e.seq)) === '[3,4]');
t('since: nothing when up to date', since(st, 4)?.length === 0);
let big = emptyState();
for (let i = 0; i < MAX_LOG + 20; i++) big = run(big, A, [pen(`k${i}`, [1, 1])]);
t('log tail is bounded', big.log.length === MAX_LOG);
t('since: too far back asks for the snapshot', since(big, 3) === null);

// Per-person undo and redo
let u = emptyState();
u = run(u, A, [pen('a1', [10, 10, 20, 20])]);
u = run(u, B, [pen('b1', [100, 100, 120, 120])]);
u = run(u, A, [{ t: 'move', p: 'p1', ids: ['a1'], dx: 5, dy: 5 }]);
const ids = (s: BoardState) => pageOf(s.doc)?.items.map((x) => x.id).join(',');
let r = undo(u, B, 'u1');
t("Bob's undo takes back Bob's stroke only", r !== null && ids(r.state) === 'a1');
r = undo(r!.state, A, 'u2');
const a1 = pageOf(r!.state.doc)?.items.find((x) => x.id === 'a1') as { pts: number[] } | undefined;
t("Alice's undo takes back her move first", JSON.stringify(a1?.pts) === '[10,10,20,20]');
t('undo counts per person', JSON.stringify(historyOf(r!.state, A)) === '{"undo":1,"redo":1}' && JSON.stringify(historyOf(r!.state, B)) === '{"undo":0,"redo":1}');
const back = redo(r!.state, B, 'r1');
t("Bob's redo brings his stroke back", back !== null && ids(back.state) === 'a1,b1');
t('undo is logged like any op', back!.entry.seq === back!.state.seq && back!.entry.op.t === 'restore');
const fresh = run(r!.state, A, [pen('a2', [5, 5])]);
t('a new change empties that person’s redo', historyOf(fresh, A).redo === 0 && historyOf(fresh, B).redo === 1);
// Bob erases Alice's stroke; Alice's undo of the add then has nothing to take back and moves on.
let e = emptyState();
e = run(e, A, [pen('x1', [1, 1]), pen('x2', [50, 50])]);
e = run(e, B, [{ t: 'del', p: 'p1', ids: ['x2'] }]);
const skip = undo(e, A, 'u');
t('undo skips a step someone else already erased', skip !== null && ids(skip.state) === '' && skip.entry.op.t === 'del');
t('nothing to undo is null', undo(emptyState(), A, 'u') === null);
let c = run(emptyState(), A, [pen('c1', [1, 1]), pen('c2', [2, 2])]);
c = run(c, A, [{ t: 'clear', p: 'p1' }]);
const unclear = undo(c, A, 'u');
t('clear can be undone, order kept', unclear !== null && ids(unclear.state) === 'c1,c2');
t('inverse of a text edit restores the old text', JSON.stringify(inverseOf(applyOp(emptyState().doc, { t: 'add', p: 'p1', item: { id: 'n', by: A, k: 'note', c: '#FFF3A3', x: 0, y: 0, text: 'old' } }), { t: 'text', p: 'p1', id: 'n', text: 'new' })) === '{"t":"text","p":"p1","id":"n","text":"old"}');

// Pages
let pg = run(emptyState(), A, [{ t: 'page:add', id: 'p2' }]);
t('a new page comes after the current one and is shown', pg.doc.pages.map((x) => x.id).join() === 'p1,p2' && pg.doc.page === 'p2');
pg = run(pg, A, [{ t: 'page:go', p: 'p1' }, { t: 'page:add', id: 'p3' }]);
t('pages insert after the current page', pg.doc.pages.map((x) => x.id).join() === 'p1,p3,p2');
t('closing the board takes it off the stream', applyOp({ ...pg.doc, open: true, air: 'full' }, { t: 'open', on: false }).air === 'off');

// Eraser hit testing
const it = (o: Record<string, unknown>): Item => ({ id: 'i', by: A, c: '#000000', w: 4, ...o }) as Item;
const stroke = it({ k: 'pen', pts: [100, 100, 200, 100] });
t('stroke hit on the ink', hitItem(stroke, 150, 104, 4));
t('stroke missed beside it', !hitItem(stroke, 150, 120, 4));
t('single-point stroke is a dot', hitItem(it({ k: 'pen', pts: [10, 10] }), 13, 10, 2));
const rect = it({ k: 'rect', x1: 100, y1: 100, x2: 300, y2: 200 });
t('rectangle hit on its edge', hitItem(rect, 300, 150, 3));
t('rectangle not hit in its empty middle', !hitItem(rect, 200, 150, 3));
t('arrow hit along the shaft', hitItem(it({ k: 'arrow', x1: 0, y1: 0, x2: 100, y2: 100 }), 50, 52, 3));
const ell = it({ k: 'ellipse', x1: 0, y1: 0, x2: 200, y2: 100 });
t('ellipse hit on its outline', hitItem(ell, 200, 50, 3) && hitItem(ell, 100, 0, 3));
t('ellipse not hit at its centre', !hitItem(ell, 100, 50, 3));
t('text hit anywhere on it', hitItem(it({ k: 'text', x: 10, y: 10, s: 40, text: 'Hello' }), 60, 30, 0));
t('note hit inside', hitItem(it({ k: 'note', x: 500, y: 500, text: '' }), 600, 600, 0));
const page = { id: 'p1', items: [it({ id: 'under', k: 'note', x: 0, y: 0, text: '' }), it({ id: 'over', k: 'pen', pts: [0, 50, 300, 50] })] };
t('topmost first', itemsAt(page, 100, 50, 4).join() === 'over,under');
t('note text wraps', JSON.stringify(wrapLines('one two three four', 9)) === '["one two","three","four"]');
const joined = (text: string, chars: number) => wrapRows(text, chars).map((r) => r.text + r.join).join('');
t('wrapped rows read as the words typed', joined('Ask about pricing', 15) === 'Ask about pricing' && wrapRows('Ask about pricing', 15).length === 2);
t('a line break reads as a space', joined('first\nsecond', 15) === 'first second');
t('a word cut across rows gets no space', joined('abcdefghijklmnopqrs', 15) === 'abcdefghijklmnopqrs' && wrapRows('abcdefghijklmnopqrs', 15).length === 2);

// Permissions
const doc = { ...emptyState().doc, drawers: [B] };
t('host and producer run the board', mayRun('host') && mayRun('producer') && !mayRun('guest'));
t('guest draws only once allowed', mayDraw('guest', B, doc.drawers) && !mayDraw('guest', A, doc.drawers));
t('outsider never draws', !mayDraw(null, A, doc.drawers));
const add: BoardOp = { t: 'add', p: 'p1', item: { id: 'z', by: B, k: 'pen', c: '#000000', w: 2, pts: [1, 1] } };
t('allowed guest may add', mayOp('guest', B, doc, add));
t('only the host clears', mayOp('host', A, doc, { t: 'clear', p: 'p1' }) && !mayOp('producer', A, doc, { t: 'clear', p: 'p1' }) && !mayOp('guest', B, doc, { t: 'clear', p: 'p1' }));
t('guest cannot turn pages, open or put it on air', !mayOp('guest', B, doc, { t: 'page:go', p: 'p1' }) && !mayOp('guest', B, doc, { t: 'air', mode: 'full' }) && !mayOp('guest', B, doc, { t: 'drawer', user: B, on: true }));
t('producer turns pages and grants', mayOp('producer', A, doc, { t: 'page:add', id: 'p9' }) && mayOp('producer', A, doc, { t: 'drawer', user: B, on: false }));
t('nobody sends restore', !mayOp('host', A, doc, { t: 'restore', p: 'p1', items: [], at: [] }));

process.stdout.write(failed ? `\n${failed} whiteboard check(s) FAILED\n` : '\nAll whiteboard checks passed\n');
process.exit(failed ? 1 : 0);
