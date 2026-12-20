/**
 * collab-frame-annotations: drawings on the frame stored with a timecoded
 * comment as validated vector shapes (utils/annotations.ts, models/Comment.ts shapes).
 * - a guest on the review page and the owner in the editor attach arrow, box
 *   and freehand shapes; both read them back (rounded, nothing extra kept)
 * - refused: unknown tool or colour, points outside the frame, NaN, odd
 *   point lists, an arrow with 3 points, too many shapes, too many points,
 *   a non-list
 * - a reply never carries shapes
 *
 *   run (from backend/):  npx tsx src/services/review/__checks__/review-annotations-db.check.ts
 *   needs: CHECK_MONGO_URI, redis-server on the PATH.
 */
import { finish } from '../../publicApi/__checks__/harness';
import { call, check, makeLink, startReview } from './reviewHarness';
import { MAX_PEN_POINTS, MAX_SHAPES, readShapes } from '../../../utils/annotations';

const KEY = 'n'.repeat(32);
type Row = { id: string; body: string; parentId: string | null; shapes?: Array<{ t: string; c: string; p: number[] }> };

function pure(): void {
  const ok = readShapes([{ t: 'arrow', c: 'red', p: [0.1, 0.2, 0.333333, 0.4], x: 'junk' }]);
  check('shapes' in ok && ok.shapes[0].p[2] === 0.3333 && !('x' in ok.shapes[0]), 'rounded, extra fields dropped', ok);
  const bad: Array<[unknown, string]> = [
    [[{ t: 'circle', c: 'red', p: [0, 0, 1, 1] }], 'unknown tool'],
    [[{ t: 'box', c: 'pink', p: [0, 0, 1, 1] }], 'unknown colour'],
    [[{ t: 'box', c: 'red', p: [0, 0, 1.2, 1] }], 'outside the frame'],
    [[{ t: 'box', c: 'red', p: [0, Number.NaN, 1, 1] }], 'NaN'],
    [[{ t: 'pen', c: 'red', p: [0, 0, 1] }], 'odd points'],
    [[{ t: 'arrow', c: 'red', p: [0, 0, 0.5, 0.5, 1, 1] }], 'arrow with 3 points'],
    [[{ t: 'pen', c: 'red', p: Array(2 * (MAX_PEN_POINTS + 1)).fill(0.5) }], 'too long a line'],
    [Array(MAX_SHAPES + 1).fill({ t: 'box', c: 'red', p: [0, 0, 1, 1] }), 'too many shapes'],
    [Array(6).fill({ t: 'pen', c: 'red', p: Array(2 * MAX_PEN_POINTS).fill(0.5) }), 'too many points in all'],
    ['shapes', 'not a list'],
  ];
  for (const [v, name] of bad) check('error' in readShapes(v), `refused: ${name}`);
}

async function main(): Promise<void> {
  pure();
  const h = await startReview('review-annotations');
  const { f, port } = h;
  const link = await makeLink(h, { kind: 'export', id: f.newExport });
  const drawn = [{ t: 'arrow', c: 'red', p: [0.1, 0.1, 0.5, 0.5] }, { t: 'box', c: 'lime', p: [0.2, 0.2, 0.6, 0.7] }, { t: 'pen', c: 'yellow', p: [0.1, 0.9, 0.2, 0.8, 0.3, 0.85] }];
  const made = await call(port, 'POST', `/api/review/${link.token}/comments`, { key: KEY, body: { name: 'Rita', body: 'This logo', at: 5, shapes: drawn } });
  const mine = (made.body.comments as Row[] | undefined)?.find((c) => c.body === 'This logo');
  check(made.status === 201 && JSON.stringify(mine?.shapes) === JSON.stringify(drawn), 'a guest draws on a comment', made.body);
  const owner = await call(port, 'GET', `/api/comments?edit=${f.edit}`, { as: f.ownerToken });
  check(JSON.stringify((owner.body.comments as Row[]).find((c) => c.body === 'This logo')?.shapes) === JSON.stringify(drawn), 'the editor reads the drawing');
  const ed = await call(port, 'POST', '/api/comments', { as: f.ownerToken, body: { edit: f.edit, body: 'Here', at: 2, shapes: [{ t: 'box', c: 'blue', p: [0, 0, 1, 1] }] } });
  check(ed.status === 201, 'the owner draws in the editor');
  const refused = await call(port, 'POST', `/api/review/${link.token}/comments`, { key: KEY, body: { name: 'Rita', body: 'x', at: 5, shapes: [{ t: 'box', c: 'red', p: [0, 0, 2, 2] }] } });
  check(refused.status === 400, 'a bad drawing is refused on the public route', refused.status);
  const reply = await call(port, 'POST', `/api/review/${link.token}/comments`, { key: KEY, body: { name: 'Rita', body: 'reply', parentId: mine?.id, shapes: drawn } });
  check(!((reply.body.comments as Row[]).find((c) => c.body === 'reply')?.shapes), 'a reply carries no drawing');
  await h.done();
  finish();
}

void main().catch((error: unknown) => { process.stdout.write(`review-annotations-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
