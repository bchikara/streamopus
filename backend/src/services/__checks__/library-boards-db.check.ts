/**
 * Sessions with only a whiteboard appear in the Library (services/libraryBoards.ts):
 * a session with a saved board that has something drawn and no takes is listed
 * with its page count and opens for its show's owner; a session already listed
 * through its takes, an empty board, a meeting and another person's show are not.
 *
 *   run:   npx tsx src/services/__checks__/library-boards-db.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb,
 *          dropped at the end). Redis is not used.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const oid = () => new mongoose.Types.ObjectId();
const page = (n: number) => ({ id: `p${n}`, items: n ? Array.from({ length: n }, (_, i) => ({ id: `i${i}`, k: 'pen' })) : [] });

async function main(): Promise<void> {
  await openCheckDb('library-boards');
  const { boardOnlySessions, boardOnlyItem, boardOnlyListItems } = await import('../libraryBoards');
  const db = mongoose.connection.db!;

  const owner = oid();
  const stranger = oid();
  const show = oid();
  const otherShow = oid();
  await db.collection('projects').insertMany([
    { _id: show, userId: owner, name: 'Board show' },
    { _id: otherShow, userId: stranger, name: 'Not mine' },
  ]);
  const [boardOnly, withTakes, emptyBoard, meeting, noBoard, elsewhere] = Array.from({ length: 6 }, oid);
  // Raw rows skip the model's defaults: give each its own share and producer token, or the unique indexes
  // (built in the background, sometimes before this insert) see two nulls.
  const tokens = (id: mongoose.Types.ObjectId) => ({ shareToken: `share-${String(id)}`, producerToken: `producer-${String(id)}` });
  await db.collection('sessions').insertMany([
    { _id: boardOnly, projectId: show, name: 'Planning on the board', startedAt: new Date('2026-11-30T10:00:00Z') },
    { _id: withTakes, projectId: show, name: 'Recorded one' },
    { _id: emptyBoard, projectId: show, name: 'Opened the board, drew nothing' },
    { _id: meeting, projectId: show, name: 'Team meeting', kind: 'meeting' },
    { _id: noBoard, projectId: show, name: 'Nothing at all' },
    { _id: elsewhere, projectId: otherShow, name: 'Someone else' },
  ].map((row) => ({ ...row, ...tokens(row._id) })));
  const savedAt = new Date('2026-11-30T11:00:00Z');
  await db.collection('whiteboards').insertMany([
    { sessionId: boardOnly, pages: [page(2), page(0), page(1)], savedAt },
    { sessionId: withTakes, pages: [page(1)], savedAt },
    { sessionId: emptyBoard, pages: [page(0)], savedAt },
    { sessionId: meeting, pages: [page(1)], savedAt },
    { sessionId: elsewhere, pages: [page(1)], savedAt },
  ]);

  const listed = new Set([String(withTakes)]);
  const found = await boardOnlySessions([show], listed);
  check(found.length === 1 && found[0].sessionId === String(boardOnly), 'only the board-only session of the show is found', found);
  check(found[0]?.pages === 2, 'pages counted are the ones with something drawn', found[0]?.pages);
  check(found[0]?.at.toISOString() === '2026-11-30T10:00:00.000Z', 'dated by when the session started');

  const rows = await boardOnlyListItems([show], listed, new Map([[String(show), 'Board show']]));
  check(rows.length === 1 && rows[0].key === String(boardOnly) && rows[0].takes.length === 0 && rows[0].board === 2 && rows[0].showName === 'Board show', 'list row: no takes, board pages, show name', rows[0]);

  const item = await boardOnlyItem(String(owner), String(boardOnly));
  check(item?.board === 2 && item.showName === 'Board show' && item.takes.length === 0 && item.clips.length === 0, 'the owner opens it', item);
  check((await boardOnlyItem(String(stranger), String(boardOnly))) === null, 'someone without the show cannot open it');
  check((await boardOnlyItem(String(owner), String(emptyBoard))) === null, 'an empty board is not an item');
  check((await boardOnlyItem(String(owner), String(meeting))) === null, 'a meeting is not listed this way');
  check((await boardOnlyItem(String(owner), String(noBoard))) === null, 'a session with no board is not an item');
  check((await boardOnlySessions([], new Set())).length === 0, 'no shows, nothing');

  await closeCheckDb();
}

main()
  .catch((error: unknown) => { failed++; process.stdout.write(`FAIL crashed ${(error as Error).stack ?? String(error)}\n`); })
  .finally(() => {
    process.stdout.write(failed ? `\n${failed} failed, ${passed} passed\n` : `\n${passed} passed\n`);
    process.exit(failed ? 1 : 0);
  });
