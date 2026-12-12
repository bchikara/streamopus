/**
 * Take segment uploads against the session's takes (rec-selective-mixminus; multipartController refuseLeftOut,
 * utils/recordSelection.ts segmentRefusal), against a real Mongo. Security review 2026-12-11.
 *
 *   run:   npx tsx src/controllers/__checks__/take-segment-guard-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *
 * A guest whose camera is left out of the running take: their camera for it is refused, their mic is taken;
 * a made-up take id is refused; an old take outside the grace window is refused; a take that ended a minute
 * ago is refused without an earlier take segment of theirs to it (one from another session, an ordinary upload
 * naming the take, one started after the take ended, an aborted one: none count) and accepted with one; the host is not held to
 * the take list; someone not left out may still finish an older take.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('take-segment-guard');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

async function outcome(fn: () => Promise<void>): Promise<string> {
  try { await fn(); return 'ok'; } catch (e) { return `refused: ${(e as Error).message}`; }
}

async function main(): Promise<void> {
  await openCheckDb('take-segment-guard');
  const mongoose = (await import('mongoose')).default;
  const { refuseLeftOut } = await import('../multipartController');
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const id = () => new mongoose.Types.ObjectId();
  const host = id();
  const guest = id();
  const other = id();
  const sessionId = id();
  const now = Date.now();
  await db.collection('sessions').insertOne({
    _id: sessionId, userId: host, recordingActive: true, activeRecordingId: 'rec-new',
    recordSkip: [{ userId: guest, sources: ['camera'] }],
    recordingTakes: [
      { takeId: 'rec-old', skip: [], endedAt: now - 25 * 60 * 60_000 },
      { takeId: 'rec-just', skip: [], endedAt: now - 60_000, people: [String(other)] },
      { takeId: 'rec-onstage', skip: [], endedAt: now - 60_000, people: [String(guest)] },
      { takeId: 'rec-new', skip: [{ userId: guest, sources: ['camera'] }] },
    ],
  });
  const sid = String(sessionId);
  const g = String(guest);
  const run = (user: string, take: string, stream: string) => outcome(() => refuseLeftOut(sid, user, take, stream));

  t('the running take: the left-out camera is refused', (await run(g, 'rec-new', 'camera')).startsWith('refused'));
  t('the running take: the mic is taken', (await run(g, 'rec-new', 'audio')) === 'ok');
  t('a mismatched (made-up) take id is refused', (await run(g, 'rec-made-up', 'camera')).startsWith('refused'));
  t('an old take outside the grace window is refused', (await run(g, 'rec-old', 'camera')).startsWith('refused'));
  t('a take that just ended, with no earlier upload of theirs, is refused', (await run(g, 'rec-just', 'camera')).startsWith('refused'));
  let n = 0;
  const upload = (over: Record<string, unknown>) => db.collection('multipartuploads').insertOne({
    userId: guest, sessionId, recordingClientId: 'rec-just', takeSegment: true, uploadId: `u-${now}-${n++}`, key: 'k', bucket: 'b', fileName: 'f', fileSize: 1,
    fileType: 'video', mimeType: 'video/webm', totalParts: 1, status: 'uploading', createdAt: new Date(now - 120_000), ...over,
  });
  await upload({ sessionId: id() });
  t('an anchor from another session does not count', (await run(g, 'rec-just', 'camera')).startsWith('refused'));
  await upload({ takeSegment: undefined, streamType: undefined });
  t('a self-made ordinary upload naming the take does not count', (await run(g, 'rec-just', 'camera')).startsWith('refused'));
  await upload({ createdAt: new Date(now - 30_000) });
  t('an anchor created after the take ended does not count', (await run(g, 'rec-just', 'camera')).startsWith('refused'));
  await upload({ status: 'aborted' });
  t('an aborted upload does not count', (await run(g, 'rec-just', 'camera')).startsWith('refused'));
  await upload({});
  t('a take that just ended, with an earlier take segment of theirs in this session, is accepted (late segment)', (await run(g, 'rec-just', 'camera')) === 'ok');
  t('a take that just ended that they were on stage for (server side) is accepted with no earlier upload (first segment after Stop)', (await run(g, 'rec-onstage', 'audio')) === 'ok');
  // Round 4: another session of the same show with no takes yet cannot take a take id of this one.
  const otherSession = id();
  await db.collection('sessions').insertOne({ _id: otherSession, userId: host, recordingActive: false, recordingTakes: [] });
  t('a take id this session never stamped is refused (another session of the show, no takes yet)', (await outcome(() => refuseLeftOut(String(otherSession), String(other), 'rec-new', 'camera'))).startsWith('refused'));
  t('the host is not held to the take list', (await run(String(host), 'rec-early', 'camera')) === 'ok');
  t('someone not left out may finish an older take', (await run(String(other), 'rec-old', 'camera')) === 'ok');
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'take-segment-guard: all passed\n');
    process.exit(failed ? 1 : 0);
  });
