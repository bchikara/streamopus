/**
 * A take is bound to one session (rec-selective-mixminus, security review rounds 7 and 8; services/takeSelection.ts,
 * services/takeParts.ts ensureRecording, services/backupCopy/apply.ts readBackupCopy, services/takeOrphans.ts),
 * against a real Mongo.
 *
 *   run:   npx tsx src/services/__checks__/take-binding-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *
 * Asserts: take ids are made by the server and never repeat; a take's start (stampTakeStart) stamps the selection
 * as it was then and makes the Recording bound to that session; complete never makes a session take's Recording
 * (a take the server never started is refused), never joins a caller naming another session, or none, and the
 * first part names the take; the backup copy of a session take with no stamp keeps nobody's pieces, host
 * included, and one with no session keeps none; the orphan sweep reaches an orphan behind more than a batch of
 * assembled rows; a take moved to another show and completed again stays one Recording (session take and take with
 * no session).
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('take-binding');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};
const threw = async (fn: () => Promise<unknown>): Promise<string> => { try { await fn(); return 'no'; } catch (e) { return (e as Error).constructor.name; } };

async function main(): Promise<void> {
  await openCheckDb('take-binding');
  const mongoose = (await import('mongoose')).default;
  const { newTakeId, stampTakeStart, TAKE_PLACEHOLDER_NAME } = await import('../takeSelection');
  const { ensureRecording } = await import('../takeParts');
  const { readBackupCopy } = await import('../backupCopy/apply');
  const { sweepOrphanSegments, sweepEmptyTakes, ORPHAN_SEGMENT_DAYS, EMPTY_TAKE_DAYS } = await import('../takeOrphans');
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const id = () => new mongoose.Types.ObjectId();
  const show = id();
  const host = id();
  const guest = id();
  const a = id();
  const b = id();
  await db.collection('sessions').insertMany([
    { _id: a, userId: host, projectId: show, shareToken: `bind-a-${a}`, recordingTakes: [], recordSkip: [{ userId: guest, sources: ['camera'] }] },
    { _id: b, userId: guest, projectId: show, shareToken: `bind-b-${b}`, recordingTakes: [] },
  ]);

  const ids = new Set(Array.from({ length: 200 }, () => newTakeId()));
  t('take ids are made by the server and never repeat', ids.size === 200 && [...ids].every((x) => /^take-[0-9a-z]+-[0-9a-f]{18}$/.test(x)));

  const job = (sessionId: unknown, take = 'take-1') => ({ recordingClientId: take, userId: String(host), projectId: String(show), sessionId: sessionId ? String(sessionId) : undefined, name: 'Take', streams: { camera: 1 } });
  t('complete never makes a session take the server did not start', (await threw(() => ensureRecording(job(a, 'take-never-started')))) === 'TakeSessionMismatch'
    && !(await db.collection('recordings').findOne({ tempRecordingId: 'take-never-started' })));
  t('the start binds the take', await stampTakeStart({ sessionId: String(a), projectId: show, takeId: 'take-1', startedAt: new Date() }));
  const started = await db.collection('sessions').findOne({ _id: a });
  const stamp = (started?.recordingTakes ?? []).find((x: { takeId?: string }) => x.takeId === 'take-1');
  t('the start stamps the selection as it was then', JSON.stringify(stamp?.skip?.[0]?.sources) === '["camera"]', JSON.stringify(stamp));
  const made = await db.collection('recordings').findOne({ tempRecordingId: 'take-1' });
  t('the start makes the Recording, bound to its session', String(made?.sessionId) === String(a) && made?.name === TAKE_PLACEHOLDER_NAME);
  const rec = await ensureRecording(job(a));
  t('complete joins it, and the first part names it', String(rec._id) === String(made?._id) && rec.name === 'Take', rec.name);
  t('a caller naming another session of the show never joins it', (await threw(() => ensureRecording(job(b)))) === 'TakeSessionMismatch');
  t('nor one naming no session', (await threw(() => ensureRecording(job(null)))) === 'TakeSessionMismatch');
  t('the right session still reaches it', String((await ensureRecording(job(a)))._id) === String(rec._id));

  // bug-moved-take-second-recording: a take moved to another show (libraryMoveController, one take: its session keeps
  // its show) and completed again stays one Recording, in its new show.
  const other = id();
  const moveTo = async (take: string, show2: unknown) => db.collection('recordings').updateOne({ tempRecordingId: take }, { $set: { projectId: show2 } });
  await moveTo('take-1', other);
  const again = await ensureRecording(job(a));
  const copies = await db.collection('recordings').find({ tempRecordingId: 'take-1' }).toArray();
  t('a moved session take completed again: exactly one Recording, in its new show', String(again._id) === String(rec._id) && copies.length === 1
    && String(copies[0].projectId) === String(other), `${copies.length} ${copies.map((c) => String(c.projectId)).join(',')}`);
  const loose = (take: string, user = host) => ({ recordingClientId: take, userId: String(user), projectId: String(show), name: 'Solo', streams: { camera: 1 } });
  const solo = await ensureRecording(loose('take-solo'));
  await db.collection('recordings').updateOne({ _id: solo._id as InstanceType<typeof mongoose.Types.ObjectId> }, { $set: { [`takeParts.${String(host)}`]: { status: 'ready' } } });
  await moveTo('take-solo', other);
  const soloAgain = await ensureRecording(loose('take-solo'));
  const soloCopies = await db.collection('recordings').find({ tempRecordingId: 'take-solo' }).toArray();
  t('a moved take with no session completed again: exactly one Recording, in its new show', String(soloAgain._id) === String(solo._id) && soloCopies.length === 1
    && String(soloCopies[0].projectId) === String(other), `${soloCopies.length}`);
  await moveTo('take-1', show);

  const pieces = [host, guest].map((u, i) => ({ userId: String(u), egressId: `e${i}`, key: `k${i}`, startMs: 0, status: 'saved', durationSec: 5 }));
  const noStamp = await db.collection('recordings').insertOne({ projectId: show, sessionId: a, tempRecordingId: 'take-unstamped', name: 'x', backupCopy: { takeStartMs: 0, pieces } });
  const kept = await readBackupCopy(String(noStamp.insertedId));
  t('backup copy with a missing stamp: nobody\'s pieces, the host\'s included', kept?.pieces.length === 0, JSON.stringify(kept?.pieces.map((p) => p.userId)));
  const noSession = await db.collection('recordings').insertOne({ projectId: show, tempRecordingId: 'take-nosession', name: 'y', backupCopy: { takeStartMs: 0, pieces } });
  t('backup copy of a take with no session: none', (await readBackupCopy(String(noSession.insertedId)))?.pieces.length === 0);

  const old = new Date(Date.now() - (ORPHAN_SEGMENT_DAYS + 1) * 24 * 3600_000);
  const row = (n: number, over: Record<string, unknown>) => ({ userId: host, projectId: show, sessionId: a, recordingClientId: 'take-1', streamType: 'camera', segmentIndex: n, uploadId: `b-${n}`, key: `uploads/bind/${n}`, bucket: 'b', fileName: 'f', fileSize: 1, fileType: 'video', mimeType: 'video/webm', totalParts: 1, status: 'completed', updatedAt: old, ...over });
  await db.collection('recordings').updateOne({ _id: rec._id as InstanceType<typeof mongoose.Types.ObjectId> }, { $set: { [`takeParts.${String(host)}`]: { status: 'ready' } } });
  await db.collection('multipartuploads').insertMany(Array.from({ length: 520 }, (_, n) => row(n, {})));
  const orphan = await db.collection('multipartuploads').insertOne(row(9999, { userId: guest, recordingClientId: 'take-made-up' }));
  let swept = 0;
  for (let i = 0; i < 3; i++) swept += await sweepOrphanSegments();
  const status = (await db.collection('multipartuploads').findOne({ _id: orphan.insertedId }))?.status;
  t('the sweep reaches an orphan behind more than a batch of assembled rows', status === 'aborted' && swept === 1, `${status} ${swept}`);
  t('assembled rows are kept and marked checked', (await db.collection('multipartuploads').countDocuments({ recordingClientId: 'take-1', status: 'completed', orphanCheckedAt: { $exists: true } })) === 520);

  const longAgo = new Date(Date.now() - (EMPTY_TAKE_DAYS + 1) * 24 * 3600_000);
  const empty = (take: string, over: Record<string, unknown> = {}) => ({ projectId: show, sessionId: b, tempRecordingId: take, name: TAKE_PLACEHOLDER_NAME, createdAt: longAgo, ...over });
  await db.collection('recordings').insertMany([
    empty('take-empty'), empty('take-recent', { createdAt: new Date() }), empty('take-got-a-part', { takeParts: { [String(host)]: { status: 'assembling' } } }),
    empty('take-running'),
  ]);
  await db.collection('sessions').updateOne({ _id: b }, { $set: { recordingActive: true, activeRecordingId: 'take-running' } });
  const gone = await sweepEmptyTakes();
  const left = (await db.collection('recordings').find({ tempRecordingId: { $in: ['take-empty', 'take-recent', 'take-got-a-part', 'take-running'] } }).toArray()).map((r) => r.tempRecordingId).sort();
  t('a started take that never got anything is removed; recent, running and started ones stay', gone === 1 && JSON.stringify(left) === '["take-got-a-part","take-recent","take-running"]', `${gone} ${JSON.stringify(left)}`);
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'take-binding: all passed\n');
    process.exit(failed ? 1 : 0);
  });
