/**
 * A take is bound to one session (rec-selective-mixminus, security review round 7; services/takeSelection.ts,
 * services/takeParts.ts ensureRecording, services/backupCopy/apply.ts readBackupCopy, services/takeOrphans.ts),
 * against a real Mongo.
 *
 *   run:   npx tsx src/services/__checks__/take-binding-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *
 * Asserts: a take id stamped by one session of a show counts as used for any other session of it (a second
 * session's start is refused), not for another show; a take's Recording never joins a caller naming another
 * session, or none; the backup copy of a session take with no stamp keeps only the host's pieces (no guest
 * media), and one with no session keeps none; the orphan sweep reaches an orphan behind more than a batch of
 * assembled rows.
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
  const { takeIdUsedInShow } = await import('../takeSelection');
  const { ensureRecording } = await import('../takeParts');
  const { readBackupCopy } = await import('../backupCopy/apply');
  const { sweepOrphanSegments, ORPHAN_SEGMENT_DAYS } = await import('../takeOrphans');
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const id = () => new mongoose.Types.ObjectId();
  const show = id();
  const otherShow = id();
  const host = id();
  const guest = id();
  const a = id();
  const b = id();
  await db.collection('sessions').insertMany([
    { _id: a, userId: host, projectId: show, shareToken: `bind-a-${a}`, recordingTakes: [{ takeId: 'take-1', skip: [] }] },
    { _id: b, userId: guest, projectId: show, shareToken: `bind-b-${b}`, recordingTakes: [] },
  ]);

  t('a take id stamped by one session counts as used in the whole show', await takeIdUsedInShow(show, 'take-1'));
  t('not in another show, and a new id is free', !(await takeIdUsedInShow(otherShow, 'take-1')) && !(await takeIdUsedInShow(show, 'take-2')));

  const job = (sessionId: unknown) => ({ recordingClientId: 'take-1', userId: String(host), projectId: String(show), sessionId: sessionId ? String(sessionId) : undefined, name: 'Take', streams: { camera: 1 } });
  const rec = await ensureRecording(job(a));
  t('the Recording is bound to the session that made it', String(rec.sessionId) === String(a));
  t('a caller naming another session of the show never joins it', (await threw(() => ensureRecording(job(b)))) === 'TakeSessionMismatch');
  t('nor one naming no session', (await threw(() => ensureRecording(job(null)))) === 'TakeSessionMismatch');
  t('the right session still reaches it', String((await ensureRecording(job(a)))._id) === String(rec._id));

  const pieces = [host, guest].map((u, i) => ({ userId: String(u), egressId: `e${i}`, key: `k${i}`, startMs: 0, status: 'saved', durationSec: 5 }));
  const noStamp = await db.collection('recordings').insertOne({ projectId: show, sessionId: a, tempRecordingId: 'take-unstamped', name: 'x', backupCopy: { takeStartMs: 0, pieces } });
  const kept = await readBackupCopy(String(noStamp.insertedId));
  t('backup copy with a missing stamp: only the host\'s pieces, no guest media', kept?.pieces.length === 1 && kept.pieces[0].userId === String(host), JSON.stringify(kept?.pieces.map((p) => p.userId)));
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
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'take-binding: all passed\n');
    process.exit(failed ? 1 : 0);
  });
