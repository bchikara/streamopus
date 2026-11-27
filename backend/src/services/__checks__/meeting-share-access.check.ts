// Standalone check for who reads and searches a meeting once it can be shared by link
// (services/meetingReaders.ts, services/meetingNotesStore.ts). No database: the paths checked
// decide before any query.
//
//   run (from backend/):  npx tsx src/services/__checks__/meeting-share-access.check.ts
//
// Asserts: the host reads as owner; a teammate on sharedWith reads, not as owner; the search
// filter covers hosted, shared, spoken-in and opted-out meetings and nothing else; a share link
// path carries the meeting and token; the token compare refuses a wrong or missing token.

import mongoose from 'mongoose';
import { meetingReader, searchableMeetingsFilter } from '../meetingReaders';
import { sharePath, tokenMatches } from '../meetingNotesStore';

let failed = 0;
const t = (name: string, ok: boolean, got?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || got === undefined ? '' : ` -> ${JSON.stringify(got)}`}\n`);
};

async function main(): Promise<void> {
  const host = new mongoose.Types.ObjectId().toString();
  const mate = new mongoose.Types.ObjectId().toString();
  const m = { userId: host, sessionId: new mongoose.Types.ObjectId(), startedAt: new Date(), people: [], optedOut: [], sharedWith: [mate] };
  t('host reads as owner', JSON.stringify(await meetingReader(m, host)) === '{"owner":true}');
  t('shared teammate reads, not as owner', JSON.stringify(await meetingReader(m, mate)) === '{"owner":false}');
  t('signed out reads nothing', (await meetingReader(m, undefined)) === null);
  const f = searchableMeetingsFilter(mate) as { $or: Array<Record<string, unknown>> };
  const keys = f.$or.map((o) => Object.keys(o)[0]).sort().join(',');
  t('search covers hosted, shared, spoke in, opted out only', keys === 'optedOut,people.userId,sharedWith,userId', keys);
  t('search on hosted uses an ObjectId', f.$or.some((o) => o.userId instanceof mongoose.Types.ObjectId));
  t('share path', sharePath('abc', 'tok') === '/dashboard/library/meeting/abc?share=tok');
  t('token match', tokenMatches('abcdef', 'abcdef') && !tokenMatches('abcdef', 'abcdeg') && !tokenMatches(undefined, 'x') && !tokenMatches('abc', 'abcd'));
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
  process.exit(failed ? 1 : 0);
}

void main();
