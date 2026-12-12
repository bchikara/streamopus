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
  const { refuseLateResume, refuseLeftOut } = await import('../multipartController');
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
  // Round 5: new segments only within 2 minutes and only new indexes; resuming a pre-end upload runs on.
  await db.collection('sessions').updateOne({ _id: sessionId }, { $push: { recordingTakes: { $each: [{ takeId: 'rec-ten', skip: [], endedAt: now - 10 * 60_000, people: [g] }, { takeId: 'rec-2h', skip: [{ userId: guest, sources: ['screen'] }], endedAt: now - 2 * 3600_000, people: [g] }] } } } as never);
  t('a new segment 10 minutes after the end is refused (even for someone who was on stage)', (await run(g, 'rec-ten', 'audio')).startsWith('refused'));
  await upload({ recordingClientId: 'rec-onstage', streamType: 'audio', segmentIndex: 0, status: 'completed' });
  t('an index already in is not replaced after the take ended', (await outcome(() => refuseLeftOut(sid, g, 'rec-onstage', 'audio', 0))).startsWith('refused'));
  t('a new index of a just-ended take they were in is accepted', (await outcome(() => refuseLeftOut(sid, g, 'rec-onstage', 'audio', 1))) === 'ok');
  await upload({ recordingClientId: 'rec-2h', uploadId: 'resume-me', createdAt: new Date(now - 2 * 3600_000 - 5000) });
  t('resuming a pre-end upload 2 hours later is accepted', (await outcome(() => refuseLateResume('resume-me'))) === 'ok');
  await upload({ recordingClientId: 'rec-2h', uploadId: 'late-start', createdAt: new Date(now - 3600_000) });
  t('an upload started after the grace cannot be resumed', (await outcome(() => refuseLateResume('late-start'))).startsWith('refused'));
  t('a resume a day and more after the end is refused', (await outcome(() => refuseLateResume('resume-me', now + 23 * 3600_000))).startsWith('refused'));
  t('a new segment index after the grace window is refused', (await outcome(() => refuseLeftOut(sid, g, 'rec-2h', 'audio', 7))).startsWith('refused'));
  // Round 5 follow-up: no second upload reserved for an index, in the running take or the grace.
  await upload({ recordingClientId: 'rec-new', streamType: 'audio', segmentIndex: 3, status: 'pending', createdAt: new Date(now) });
  t('a second upload of an index already being uploaded is refused (no reserving to fill later)', (await outcome(() => refuseLeftOut(sid, g, 'rec-new', 'audio', 3))).startsWith('refused'));
  t('the next index in the running take is accepted', (await outcome(() => refuseLeftOut(sid, g, 'rec-new', 'audio', 4))) === 'ok');
  await upload({ recordingClientId: 'rec-onstage', streamType: 'audio', segmentIndex: 5, status: 'pending', createdAt: new Date(now) });
  t('a reserved index of a just-ended take is refused', (await outcome(() => refuseLeftOut(sid, g, 'rec-onstage', 'audio', 5))).startsWith('refused'));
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
