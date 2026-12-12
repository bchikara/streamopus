/**
 * Orphan take segments are swept (rec-selective-mixminus; ../takeOrphans.ts), against a real Mongo.
 *
 *   run:   npx tsx src/services/__checks__/take-orphans-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end. Storage deletes
 *          that fail (no bucket) are logged and do not change the outcome checked here (the rows).
 *
 * Asserts: a week-old segment under a made-up take id, one under a real take's id but another session, and one
 * of a person whose part never assembled are swept (status aborted); a segment of an assembled part, a phone
 * camera's assembled part, and a fresh orphan are kept.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('take-orphans');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

async function main(): Promise<void> {
  await openCheckDb('take-orphans');
  const mongoose = (await import('mongoose')).default;
  const { sweepOrphanSegments, ORPHAN_SEGMENT_DAYS } = await import('../takeOrphans');
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const id = () => new mongoose.Types.ObjectId();
  const project = id();
  const session = id();
  const host = id();
  const guest = id();
  const late = id();
  const old = new Date(Date.now() - (ORPHAN_SEGMENT_DAYS + 1) * 24 * 3600_000);
  await db.collection('recordings').insertOne({ projectId: project, tempRecordingId: 'take-real', sessionId: session, name: 'Take', takeParts: { [String(host)]: { status: 'ready' }, [`phone-${String(guest)}`]: { status: 'ready' } } });
  let n = 0;
  const seg = async (over: Record<string, unknown>) => {
    const _id = id();
    await db.collection('multipartuploads').insertOne({
      _id, userId: host, projectId: project, sessionId: session, recordingClientId: 'take-real', streamType: 'camera', segmentIndex: 0,
      uploadId: `u-${n++}`, key: `uploads/orphan-check/${n}.webm`, bucket: 'b', fileName: 'f', fileSize: 1, fileType: 'video', mimeType: 'video/webm',
      totalParts: 1, status: 'completed', updatedAt: old, ...over,
    });
    return _id;
  };
  const assembled = await seg({});
  const phone = await seg({ userId: guest, phoneCameraId: id() });
  const madeUp = await seg({ userId: guest, recordingClientId: 'take-made-up' });
  const otherSession = await seg({ userId: guest, sessionId: id() });
  const neverAssembled = await seg({ userId: late });
  const fresh = await seg({ userId: guest, recordingClientId: 'take-fresh', updatedAt: new Date() });

  const removed = await sweepOrphanSegments();
  const status = async (rowId: InstanceType<typeof mongoose.Types.ObjectId>) => (await db.collection('multipartuploads').findOne({ _id: rowId }))?.status;
  t('three orphans swept', removed === 3, String(removed));
  t('a segment under a made-up take id is swept', (await status(madeUp)) === 'aborted');
  t('a segment under a real take id but another session is swept', (await status(otherSession)) === 'aborted');
  t('a segment of a person whose part never assembled is swept', (await status(neverAssembled)) === 'aborted');
  t('an assembled part\'s segment is kept', (await status(assembled)) === 'completed');
  t('a phone camera\'s assembled part is kept', (await status(phone)) === 'completed');
  t('a fresh orphan is kept until it is old enough', (await status(fresh)) === 'completed');
  t('a second sweep finds nothing new', (await sweepOrphanSegments()) === 0);
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'take-orphans: all passed\n');
    process.exit(failed ? 1 : 0);
  });
