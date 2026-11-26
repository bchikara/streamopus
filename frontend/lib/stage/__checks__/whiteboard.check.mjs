// Run: node --experimental-strip-types lib/stage/__checks__/whiteboard.check.mjs
// The studio whiteboard on the client (tracker web-whiteboard): the shared document file is the same word for
// word as the backend's; server entries apply in seq order, duplicates are ignored and a gap is flagged; own
// changes show at once and drop when echoed by cid; point batches of one stroke leave merged into one op;
// refused or stale pending ops fall away; the board on air (full, beside people) re-places people and leaves the
// saved scene untouched; the brand palette; the hand-written PDF has a valid header, objects at the offsets the
// xref table gives, a trailer, startxref and %%EOF, and carries each JPEG byte for byte.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const S = await import('../whiteboardSync.ts');
const D = await import('../whiteboardDoc.ts');
const { applyBoard, readBoardAir, SIDE_COLUMN } = await import('../boardAir.ts');
const { buildPdf } = await import('../pdfWriter.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + JSON.stringify(x) : '')); };

// One document model on both sides
const here = fileURLToPath(new URL('../whiteboardDoc.ts', import.meta.url));
const there = fileURLToPath(new URL('../../../../backend/src/utils/whiteboardDoc.ts', import.meta.url));
t('frontend and backend whiteboardDoc.ts are identical', readFileSync(here, 'utf8') === readFileSync(there, 'utf8'));

// Ordering and merging
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const add = (id, pts) => ({ t: 'add', p: 'p1', item: { id, by: A, k: 'pen', c: '#000000', w: 4, pts } });
const entry = (seq, op, cid = `c${seq}`) => ({ seq, by: A, cid, op });
let s = S.emptySynced();
s = S.receive(s, [entry(2, { t: 'pts', p: 'p1', id: 's1', pts: [3, 3] }), entry(1, add('s1', [1, 1]))]);
t('entries apply in seq order whatever order they arrive', s.seq === 2 && JSON.stringify(D.pageOf(s.confirmed).items[0].pts) === '[1,1,3,3]');
const same = S.receive(s, [entry(2, { t: 'pts', p: 'p1', id: 's1', pts: [3, 3] })]);
t('a duplicate entry is ignored', JSON.stringify(same.confirmed) === JSON.stringify(s.confirmed) && same.seq === 2);
const gap = S.receive(s, [entry(5, add('s9', [9, 9]))]);
t('a missing seq flags a gap and applies nothing past it', gap.gap && gap.seq === 2 && D.pageOf(gap.confirmed).items.length === 1);
const snap = S.fromSnapshot(gap, s.confirmed, 7);
t('the snapshot clears the gap', !snap.gap && snap.seq === 7);

let m = S.emptySynced();
m = S.queueLocal(m, add('L1', [10, 10]), 'k1', 0);
m = S.queueLocal(m, { t: 'pts', p: 'p1', id: 'L1', pts: [11, 11] }, 'k2', 1);
m = S.queueLocal(m, { t: 'pts', p: 'p1', id: 'L1', pts: [12, 12] }, 'k3', 2);
t('own changes show at once', JSON.stringify(D.pageOf(S.viewOf(m)).items[0].pts) === '[10,10,11,11,12,12]');
let n = 0;
const out = S.outgoing(m, () => `m${n++}`, 10);
t('point batches of one stroke leave as one op', out.send.length === 2 && out.send[1].op.t === 'pts' && JSON.stringify(out.send[1].op.pts) === '[11,11,12,12]', out.send);
t('nothing is sent twice', S.outgoing(out.s, () => 'x', 11).send.length === 0);
// The server echoes the add and the merged points, with another person's stroke between them.
let e = S.receive(out.s, [entry(1, out.send[0].op, out.send[0].cid), entry(2, add('B1', [50, 50])), entry(3, out.send[1].op, out.send[1].cid)]);
t('echoed ops leave pending', e.pending.length === 0);
t('merged result matches the server order', D.pageOf(S.viewOf(e)).items.map((x) => x.id).join() === 'L1,B1' && JSON.stringify(D.pageOf(e.confirmed).items[0].pts) === '[10,10,11,11,12,12]');
let r = S.queueLocal(S.emptySynced(), add('R1', [1, 1]), 'r1', 0);
r = S.outgoing(r, () => 'z', 0).s;
t('a refused op is dropped', S.drop(r, ['r1']).pending.length === 0);
t('a sent op never echoed falls away after PENDING_MS', S.prune(r, S.PENDING_MS + 1).pending.length === 0 && S.prune(r, 10).pending.length === 1);
t('an unsent op is never pruned', S.prune(S.queueLocal(S.emptySynced(), add('U', [1, 1]), 'u', 0), 99999).pending.length === 1);

// On the stream
const layer = (id, type, extra = {}) => ({ id, type, name: id, x: 0, y: 0, w: 100, h: 100, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, props: {}, ...extra });
const scene = { id: 's', name: 'Live', layers: [layer('bg', 'image'), layer('grid', 'grid'), layer('host', 'person'), layer('scr', 'screen')] };
const frozen = JSON.stringify(scene);
t('no board leaves the scene as is', applyBoard(scene, null) === scene && applyBoard(scene, { mode: 'nope' }) === scene && readBoardAir({ mode: 'side' })?.mode === 'side');
const full = applyBoard(scene, { mode: 'full' });
t('full: the board fills the picture, people hidden', full.layers.at(-1).props.kind === 'whiteboard' && full.layers.at(-1).w === 100 && !full.layers.find((l) => l.id === 'grid').visible);
const side = applyBoard(scene, { mode: 'side' });
const grid = side.layers.find((l) => l.id === 'grid');
const host = side.layers.find((l) => l.id === 'host');
t('side: people stacked in the right column', grid.x === SIDE_COLUMN.x && host.x === SIDE_COLUMN.x && host.y > grid.y && host.y + host.h <= SIDE_COLUMN.y + SIDE_COLUMN.h + 0.01);
t('side: the board is 16:9 on the left', side.layers.at(-1).x < SIDE_COLUMN.x && side.layers.at(-1).w === side.layers.at(-1).h);
t('the saved scene is never changed', JSON.stringify(scene) === frozen);
t('palette: black, white, then the brand, solid colours only', JSON.stringify(S.boardColors({ accent: '#c7f000', text: '#FFFFFF', surface: '#2B2E33cc' })) === JSON.stringify(['#000000', '#FFFFFF', '#C7F000', '#2B2E33']));

// The PDF writer
const jpeg = (fill) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, fill, fill, fill, 0xff, 0xd9]);
const pdf = buildPdf([{ jpeg: jpeg(1), width: 1920, height: 1080 }, { jpeg: jpeg(2), width: 1920, height: 1080 }]);
const text = Buffer.from(pdf).toString('latin1');
t('starts with the PDF header', text.startsWith('%PDF-1.4\n'));
t('ends with %%EOF', text.endsWith('%%EOF\n'));
const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
t('startxref points at the xref table', text.slice(startxref, startxref + 5) === 'xref\n');
const head = /xref\n0 (\d+)\n/.exec(text.slice(startxref));
const count = Number(head?.[1]);
t('xref lists every object (catalog, pages, 3 per page)', count === 3 + 2 * 3);
const rows = text.slice(startxref + head[0].length).split('\n').slice(0, count);
t('xref rows are 20 bytes each', rows.every((row) => row.length === 19));
t('object 0 is the free head', rows[0] === '0000000000 65535 f ');
const offsetsOk = rows.slice(1).every((row, i) => text.slice(Number(row.slice(0, 10)), Number(row.slice(0, 10)) + `${i + 1} 0 obj`.length) === `${i + 1} 0 obj`);
t('every xref offset lands on its object', offsetsOk);
t('trailer names the size and the catalog', new RegExp(`trailer\\n<< /Size ${count} /Root 1 0 R >>`).test(text));
t('two pages in the page tree', /\/Type \/Pages \/Kids \[3 0 R 6 0 R\] \/Count 2/.test(text));
t('page is 960 x 540 points for a 16:9 picture', text.includes('/MediaBox [0 0 960 540]'));
t('each JPEG is embedded byte for byte with its length', text.includes('/Filter /DCTDecode /Length 9 >>\nstream\n') && Buffer.from(pdf).indexOf(Buffer.from(jpeg(2))) > 0);
const contentLen = /<< \/Length (\d+) >>\nstream\n(q [^\n]*)\nendstream/.exec(text);
t('content stream length matches', contentLen && Number(contentLen[1]) === contentLen[2].length);

console.log(fail ? `\n${fail} FAILED` : '\nAll whiteboard client checks passed');
process.exit(fail ? 1 : 0);
