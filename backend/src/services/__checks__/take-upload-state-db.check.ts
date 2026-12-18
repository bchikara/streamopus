/**
 * Where a still-processing take really stands, against a real Mongo (services/takeUploadState.ts, the `upload`
 * field of GET /api/projects and the Library), plus the two ways out of a take that did not finish:
 * Keep what arrived (services/keepArrived.ts) and the empty-take tidy-up (services/takeOrphans.ts
 * sweepUnfinishedEmptyTakes).
 *
 *   run:   npx tsx src/services/__checks__/take-upload-state-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *
 * Asserts: a take with a part landing a minute ago is uploading; one quiet 20 minutes with an open upload is
 * stalled; the 27 Nov case (0 sec, renamed, three weeks quiet) is abandoned; a 0-sec take with no upload ever is
 * abandoned once quiet; a take the studio is still recording is uploading; ready takes get no state; `arrived`
 * only with a ready track; Keep what arrived refuses a take still moving and one with nothing playable, and makes
 * a take with a ready track ready (unfinished track gone, open uploads closed, length from the track); the tidy-up
 * removes only week-old takes that never received media, never one with a part, a track or a live recording.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('take-upload-state');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

async function main(): Promise<void> {
  await openCheckDb('take-upload-state');
  const mongoose = (await import('mongoose')).default;
  const { takeUploadStates } = await import('../takeUploadState');
  const { keepWhatArrived } = await import('../keepArrived');
  const { sweepUnfinishedEmptyTakes } = await import('../takeOrphans');
  const { Recording } = await import('../../models/Project');
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const id = () => new mongoose.Types.ObjectId();
  const now = Date.now();
  const show = id(); const user = id(); const live = id(); const ended = id();
  await db.collection('sessions').insertMany([
    { _id: live, name: 'Live', recordingActive: true, activeRecordingId: 'take-live' },
    { _id: ended, name: 'Recording – Nov 11', recordingActive: false },
  ]);
  const rec = (take: string, ago: number, over: Record<string, unknown> = {}) => ({
    _id: id(), projectId: show, sessionId: ended, tempRecordingId: take, name: 'Recording – Nov 11', duration: 0, status: 'processing',
    trackIds: [], tracks: [], participants: [], createdAt: new Date(now - ago), updatedAt: new Date(now - ago), ...over,
  });
  const up = (take: string, ago: number, over: Record<string, unknown> = {}) => ({
    _id: id(), userId: user, projectId: show, sessionId: ended, recordingClientId: take, segmentIndex: 0, uploadId: `u-${take}-${Math.random()}`,
    key: `k/${take}`, bucket: 'b', fileName: 'f', fileSize: 0, fileType: 'video', mimeType: 'video/webm', totalParts: 1,
    completedParts: [], status: 'uploading', createdAt: new Date(now - ago), updatedAt: new Date(now - ago), ...over,
  });
  const part = { partNumber: 1, ETag: 'e', size: 8, uploadedAt: new Date() };
  const rows = {
    moving: rec('take-moving', 30 * MIN), quiet: rec('take-quiet', 40 * MIN), nov27: rec('take-nov27', 21 * DAY),
    nothing: rec('take-nothing', 30 * MIN), recording: rec('take-live', 2 * DAY, { sessionId: live }), done: rec('take-done', 2 * DAY, { status: 'ready', duration: 30 }),
    keepable: rec('take-keepable', 9 * DAY), empty: rec('take-empty', 9 * DAY), emptyWithPart: rec('take-part', 9 * DAY), young: rec('take-young', 2 * DAY),
  };
  await db.collection('recordings').insertMany(Object.values(rows));
  await db.collection('multipartuploads').insertMany([
    up('take-moving', 1 * MIN, { completedParts: [part] }), up('take-quiet', 20 * MIN, { completedParts: [part] }),
    up('take-nov27', 21 * DAY, { completedParts: [part] }), up('take-keepable', 9 * DAY), up('take-part', 9 * DAY, { completedParts: [part] }),
  ]);
  const keptTrack = id(); const lostTrack = id();
  await db.collection('tracks').insertMany([
    { _id: keptTrack, recordingId: rows.keepable._id, type: 'video', status: 'ready', duration: 42 },
    { _id: lostTrack, recordingId: rows.keepable._id, type: 'audio', status: 'processing' },
  ]);

  const states = await takeUploadStates(Object.values(rows) as never, now);
  const st = (r: { _id: unknown }) => states.get(String(r._id));
  t('a part landed a minute ago: uploading', st(rows.moving)?.state === 'uploading', JSON.stringify(st(rows.moving)));
  t('quiet 20 minutes with an open upload: stalled', st(rows.quiet)?.state === 'stalled', JSON.stringify(st(rows.quiet)));
  t('the 27 Nov case, three weeks quiet: abandoned', st(rows.nov27)?.state === 'abandoned', JSON.stringify(st(rows.nov27)));
  t('0 sec, no upload ever, quiet half an hour: abandoned', st(rows.nothing)?.state === 'abandoned', JSON.stringify(st(rows.nothing)));
  t('the studio is still recording it: uploading', st(rows.recording)?.state === 'uploading', JSON.stringify(st(rows.recording)));
  t('a ready take has no upload state', !states.has(String(rows.done._id)));
  t('clientId is the take id the browser keeps its copy under', st(rows.quiet)?.clientId === 'take-quiet');
  t('last activity is the last part', st(rows.quiet)?.lastActivityAt === new Date(now - 20 * MIN).toISOString(), st(rows.quiet)?.lastActivityAt);
  t('arrived only with something playable', st(rows.keepable)?.arrived === true && st(rows.quiet)?.arrived === false);

  t('keep: refused while it still moves', !(await keepWhatArrived(String(rows.moving._id))).ok);
  t('keep: refused with nothing playable', !(await keepWhatArrived(String(rows.quiet._id))).ok);
  const kept = await keepWhatArrived(String(rows.keepable._id));
  const after = await Recording.findById(rows.keepable._id).select('status duration').lean<{ status: string; duration: number }>();
  t('keep: the take is ready with its track\'s length', kept.ok && after?.status === 'ready' && after.duration === 42, JSON.stringify({ kept, after }));
  t('keep: the unfinished track is gone, the saved one stays', !(await db.collection('tracks').findOne({ _id: lostTrack })) && Boolean(await db.collection('tracks').findOne({ _id: keptTrack })));
  t('keep: open uploads of the take are closed', (await db.collection('multipartuploads').countDocuments({ recordingClientId: 'take-keepable', status: 'aborted' })) === 1);

  const swept = await sweepUnfinishedEmptyTakes(now);
  const left = new Set((await db.collection('recordings').find({}).project({ tempRecordingId: 1 }).toArray()).map((r) => r.tempRecordingId as string));
  t('tidy-up removes a week-old take that never received media', !left.has('take-empty') && swept >= 1, String(swept));
  t('tidy-up keeps a take with a part, a younger one and a live one', left.has('take-part') && left.has('take-young') && left.has('take-live') && left.has('take-nov27'), JSON.stringify([...left]));
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'take-upload-state: all passed\n');
    process.exit(failed ? 1 : 0);
  });
