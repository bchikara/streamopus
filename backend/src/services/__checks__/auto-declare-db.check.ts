/**
 * A closed browser never leaves a take waiting (services/autoDeclare.ts), against a real Mongo and a throwaway
 * redis-server (the assembly job is read from its queue, never run: PROCESS_ROLE=api).
 *
 *   run:   npx tsx src/services/__checks__/auto-declare-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017) and redis-server; its own database, dropped at the end.
 *
 * Asserts: a guest whose tab closed with segment 1 of 2 unsent (quiet 3 minutes, no socket) has their part declared
 * by the server: assembling, marked auto with 42 missing seconds, and one assembly job that keeps segment 0 and
 * declares segment 1 lost from its start to the take's end (the backup copy or a gap fills it). Quiet only a minute:
 * left alone. Still recording: left alone. Already declared by the device: left alone. A person with no finished
 * segment at all: their part is closed as an error so the take never spins ("Upload didn't finish"). When the
 * device comes back and declares, the auto part is upgraded (rebuilt from its own recording). The safety line:
 * backup when the backup copy filled it, missing when it did not, upgraded after the device came back.
 * Locked takes (security review): an approved take or one in the Trash is never rebuilt: ensureRecording refuses
 * (so a late device declare and the assembly job do nothing), the server's own finish skips it, the backup fill
 * leaves it alone, and the take status tells the device it is locked so it forgets its copy.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import { throwawayRedis } from '../publicApi/__checks__/harness';

process.env.MONGODB_URI = checkDbUri('auto-declare');
process.env.PROCESS_ROLE = 'api';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};
const MIN = 60_000;

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  try { await run(); } finally { redis.kill(); }
}

async function run(): Promise<void> {
  await openCheckDb('auto-declare');
  const mongoose = (await import('mongoose')).default;
  const { autoDeclareQuietTakes } = await import('../autoDeclare');
  const { takeAssemblyQueue } = await import('../../queues/takeAssemblyQueue');
  const { takeSafety } = await import('../takeUploadState');
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const id = () => new mongoose.Types.ObjectId();
  const now = Date.now();
  const show = id(); const host = id(); const guest = id(); const late = id(); const empty = id(); const typed = id();
  const ended = id(); const live = id();
  const takeStart = new Date(now - 10 * MIN);
  await db.collection('projects').insertOne({ _id: show, userId: host, name: 'Morning Show', recordings: [] });
  await db.collection('users').insertMany([guest, late, empty, typed, host].map((u) => ({ _id: u, name: 'P', email: `${String(u)}@example.test`, provider: 'local' })));
  await db.collection('sessions').insertMany([
    { _id: ended, name: 'Recording – Nov 27', userId: host, projectId: show, recordingActive: false, recordingStartTime: takeStart, recordingEndTime: new Date(+takeStart + 92_000), recordingTakes: [{ takeId: 'take-a' }, { takeId: 'take-b' }, { takeId: 'take-e' }, { takeId: 'take-d' }] },
    { _id: live, name: 'Live', userId: host, projectId: show, recordingActive: true, activeRecordingId: 'take-live', recordingTakes: [{ takeId: 'take-live' }] },
  ]);
  const rec = (take: string, session: unknown, over: Record<string, unknown> = {}) => ({ _id: id(), projectId: show, sessionId: session, tempRecordingId: take, name: 'Recording in progress', duration: 0, status: 'processing', trackIds: [], tracks: [], participants: [], createdAt: takeStart, ...over });
  await db.collection('recordings').insertMany([rec('take-a', ended), rec('take-b', ended), rec('take-e', ended), rec('take-d', ended, { takeParts: { [String(typed)]: { status: 'ready', at: new Date() } } }), rec('take-live', live)]);
  let n = 0;
  const seg = (take: string, user: unknown, session: unknown, index: number, startMs: number, status: string, ago: number) => ({
    _id: id(), userId: user, projectId: show, sessionId: session, recordingClientId: take, streamType: 'camera', segmentIndex: index, segmentStartMs: startMs,
    uploadId: `up-${n++}`, key: `k/${n}`, bucket: 'b', fileName: 'f.webm', fileSize: 0, fileType: 'video', mimeType: 'video/webm', totalParts: 1,
    completedParts: [], status, createdAt: new Date(now - ago), updatedAt: new Date(now - ago),
  });
  await db.collection('multipartuploads').insertMany([
    seg('take-a', guest, ended, 0, 0, 'completed', 4 * MIN), seg('take-a', guest, ended, 1, 50_000, 'uploading', 3 * MIN),
    seg('take-b', late, ended, 0, 0, 'completed', 1 * MIN),
    seg('take-e', empty, ended, 0, 0, 'uploading', 5 * MIN),
    seg('take-d', typed, ended, 0, 0, 'completed', 5 * MIN),
    seg('take-live', guest, live, 0, 0, 'uploading', 30 * MIN),
  ]);

  const declared = await autoDeclareQuietTakes(now);
  const part = async (take: string, user: unknown) => ((await db.collection('recordings').findOne({ tempRecordingId: take }))?.takeParts ?? {})[String(user)] as { status?: string; auto?: { lostSec: number }; error?: string } | undefined;
  const a = await part('take-a', guest);
  t('closed tab, quiet 3 min, no socket: the server declares the part', a?.status === 'assembling' && a.auto?.lostSec === 42, JSON.stringify(a));
  const job = await takeAssemblyQueue.getJob(`take:${String(guest)}:take-a`);
  t('one assembly job: segment 0 kept, segment 1 lost to the take\'s end', job?.data.streams.camera === 2 && JSON.stringify(job?.data.lost?.camera) === JSON.stringify([{ index: 1, startMs: 50_000, durationMs: 42_000 }]), JSON.stringify(job?.data));
  t('quiet only a minute: left alone', !(await part('take-b', late)));
  t('still recording: left alone', !(await part('take-live', guest)));
  const d = await part('take-d', typed);
  t('already declared by the device: left alone', d?.status === 'ready' && !d.auto);
  const e = await part('take-e', empty);
  t('nothing finished at all: closed as an error with the whole take missing, never spinning', e?.status === 'error' && e.auto?.lostSec === 92, JSON.stringify(e));
  t('two parts declared in this pass', declared === 2, String(declared));
  t('a second pass declares nothing again', (await autoDeclareQuietTakes(now + 1000)) === 0);

  const base = { _id: id(), createdAt: new Date(), status: 'ready' };
  t('safety: backup filled the stretch', takeSafety({ ...base, takeParts: { u: { status: 'ready', auto: { lostSec: 42 } } }, backupCopy: { used: [{ userId: 'u', stretches: [{ fromSec: 50, toSec: 92 }] }] } })?.kind === 'backup');
  t('safety: no backup, 42 sec missing', JSON.stringify(takeSafety({ ...base, takeParts: { u: { status: 'ready', auto: { lostSec: 42 } } } })) === '{"kind":"missing","sec":42}');
  t('safety: upgraded after the device came back', takeSafety({ ...base, takeParts: { u: { status: 'ready', upgradedAt: new Date() } } })?.kind === 'upgraded');
  t('safety: an ordinary take has none', takeSafety({ ...base, takeParts: { u: { status: 'ready' } } }) === undefined);
  await locked(db, id, show, ended, now);
  await midway(db, id, show);
  await takeAssemblyQueue.close();
}

/** Locked while assembly runs: every media write matches nothing and the old media stays (security review TOCTOU). */
async function midway(db: Db, id: () => import('mongoose').Types.ObjectId, show: unknown): Promise<void> {
  const { markStreamDone, setTakePart } = await import('../takeParts');
  const { swapTracks } = await import('../takeTracks');
  const user = String(id());
  const oldTrack = id(); const newTrack = id();
  const rec = { _id: id(), projectId: show, tempRecordingId: 'take-midway', name: 'M', duration: 30, status: 'processing', trackIds: [oldTrack], tracks: [], participants: [], takeParts: { [user]: { status: 'assembling', at: new Date() } } };
  await db.collection('recordings').insertOne(rec);
  await db.collection('tracks').insertMany([{ _id: oldTrack, recordingId: rec._id, type: 'video', status: 'ready', s3Key: 'k/old-midway' }, { _id: newTrack, recordingId: rec._id, type: 'video', status: 'ready', s3Key: 'k/new-midway' }]);
  // Approved while the job was stitching: the approval flow sets mediaLockedAt first (services/approvals/flow.ts saveIf).
  await db.collection('recordings').updateOne({ _id: rec._id }, { $set: { mediaLockedAt: new Date() } });
  let threw = '';
  try { await swapTracks(rec._id, [{ _id: oldTrack as never }], [newTrack as never]); } catch (e) { threw = (e as Error).constructor.name; }
  const after = await db.collection('recordings').findOne({ _id: rec._id });
  t('swap on a take locked midway: refused, old track still linked', threw === 'TakeLocked' && String(after?.trackIds) === String([oldTrack]), `${threw} ${String(after?.trackIds)}`);
  t('swap on a take locked midway: the new track is removed, the old one kept', !(await db.collection('tracks').findOne({ _id: newTrack })) && Boolean(await db.collection('tracks').findOne({ _id: oldTrack })));
  t('markStreamDone on a locked take writes nothing', !(await markStreamDone(String(rec._id), user, 'camera', 10)) && !(await db.collection('recordings').findOne({ _id: rec._id }))?.takeParts?.[user]?.streams);
  t('setTakePart ready on a locked take writes nothing', !(await setTakePart(String(rec._id), user, 'ready')) && (await db.collection('recordings').findOne({ _id: rec._id }))?.takeParts?.[user]?.status === 'assembling');
  await db.collection('recordings').updateOne({ _id: rec._id }, { $unset: { mediaLockedAt: 1 } });
  const fresh = id();
  await db.collection('tracks').insertOne({ _id: fresh, recordingId: rec._id, type: 'video', status: 'ready', s3Key: 'k/fresh-midway' });
  await swapTracks(rec._id, [{ _id: oldTrack as never }], [fresh as never]);
  const open = await db.collection('recordings').findOne({ _id: rec._id });
  t('reopened: the swap goes through in one write, old track gone', String(open?.trackIds) === String([fresh]) && !(await db.collection('tracks').findOne({ _id: oldTrack })));
  await backupFill(db, id, show);
}

/** The backup fill's own write (fallback.ts replaceStreamTracks) follows the same swap: a take locked midway keeps its tracks. */
async function backupFill(db: Db, id: () => import('mongoose').Types.ObjectId, show: unknown): Promise<void> {
  const r2 = await import('../r2Service');
  // No storage in this check: the upload of the rendered file is answered here; nothing else reads it.
  (r2.R2FileManager as { uploadToR2: unknown }).uploadToR2 = async () => ({ key: `uploads/fake-${Date.now()}` });
  const { replaceStreamTracks } = await import('../backupCopy/fallback');
  const user = String(id());
  const oldTrack = id();
  const rec = { _id: id(), projectId: show, tempRecordingId: 'take-fill', name: 'F', duration: 30, status: 'ready', trackIds: [oldTrack], tracks: [], participants: [], takeParts: { [user]: { status: 'ready', at: new Date() } }, mediaLockedAt: new Date() };
  await db.collection('recordings').insertOne(rec);
  await db.collection('tracks').insertOne({ _id: oldTrack, recordingId: rec._id, sourceId: `take-${user}-camera`, type: 'video', status: 'ready', s3Key: 'k/old-fill' });
  const file = { outputPath: '/nonexistent', durationSec: 40, size: 10, mimeType: 'video/webm', hasAudio: false, covered: [{ fromSec: 0, toSec: 40 }] };
  let threw = '';
  try { await replaceStreamTracks(String(rec._id), user, 'camera', file, 'backup copy'); } catch (e) { threw = (e as Error).constructor.name; }
  const locked = await db.collection('recordings').findOne({ _id: rec._id });
  const tracks = await db.collection('tracks').find({ recordingId: rec._id }).toArray();
  t('backup fill on a take approved midway: refused, the old track stays linked and alone', threw === 'TakeLocked' && String(locked?.trackIds) === String([oldTrack]) && tracks.length === 1 && locked?.duration === 30, `${threw} ${String(locked?.trackIds)} ${tracks.length}`);
  await db.collection('recordings').updateOne({ _id: rec._id }, { $unset: { mediaLockedAt: 1 } });
  await replaceStreamTracks(String(rec._id), user, 'camera', file, 'backup copy');
  const open = await db.collection('recordings').findOne({ _id: rec._id });
  const now = await db.collection('tracks').find({ recordingId: rec._id }).toArray();
  t('backup fill on an open take: the new track replaces the old one in one write', now.length === 1 && String(open?.trackIds) === String([now[0]._id]) && String(now[0]._id) !== String(oldTrack) && open?.duration === 40, `${String(open?.trackIds)} ${now.length}`);
}

type Db = NonNullable<typeof import('mongoose').default.connection.db>;
async function locked(db: Db, id: () => import('mongoose').Types.ObjectId, show: unknown, session: unknown, now: number): Promise<void> {
  const { ensureRecording, takeStatusFor, TakeLocked } = await import('../takeParts');
  const { autoDeclareQuietTakes } = await import('../autoDeclare');
  const { wholeFromBackup } = await import('../backupCopy/fallback');
  const user = id();
  const approved = { _id: id(), projectId: show, sessionId: session, tempRecordingId: 'take-approved', name: 'A', duration: 30, status: 'ready', trackIds: [], tracks: [], participants: [], takeParts: { [String(user)]: { status: 'ready', at: new Date(), auto: { at: new Date(), lostSec: 10 } } } };
  const trashed = { ...approved, _id: id(), tempRecordingId: 'take-trashed', deletedAt: new Date() };
  await db.collection('recordings').insertMany([approved, trashed]);
  await db.collection('approvals').insertOne({ kind: 'take', targetId: approved._id, status: 'approved', rounds: [], history: [] });
  await db.collection('sessions').updateOne({ _id: session as never }, { $push: { recordingTakes: { $each: [{ takeId: 'take-approved' }, { takeId: 'take-trashed' }] } } as never });
  const job = (take: string) => ({ recordingClientId: take, userId: String(user), projectId: String(show), sessionId: String(session), name: 'x', streams: { camera: 1 } });
  const refused = async (take: string) => { try { await ensureRecording(job(take)); return 'none'; } catch (e) { return e instanceof TakeLocked ? e.reason : (e as Error).message; } };
  t('late declare on an approved take: refused as approved (media unchanged)', (await refused('take-approved')) === 'approved');
  t('late declare on a take in the Trash: refused as trashed', (await refused('take-trashed')) === 'trashed');
  const before = await db.collection('recordings').findOne({ _id: approved._id });
  t('the approved take keeps its part as it was (no upgrade)', JSON.stringify(before?.takeParts) === JSON.stringify(approved.takeParts) && before?.status === 'ready');
  t('backup fill leaves an approved take alone', (await wholeFromBackup(String(approved._id), String(user))).kind === 'none');
  const status = await takeStatusFor('take-approved', String(user));
  t('the take status tells the device it is approved: keep the copy, send nothing', status?.lock === 'approved' && status.state === 'approved', JSON.stringify(status));
  const inTrash = await takeStatusFor('take-trashed', String(user));
  t('a take in the Trash reads trashed, not complete (the copy is kept)', inTrash?.state === 'trashed', JSON.stringify(inTrash));
  const other = id();
  await db.collection('multipartuploads').insertOne({ _id: id(), userId: other, projectId: show, sessionId: session, recordingClientId: 'take-trashed', streamType: 'camera', segmentIndex: 0, segmentStartMs: 0, uploadId: 'up-trash', key: 'k/t', bucket: 'b', fileName: 'f', fileSize: 0, fileType: 'video', mimeType: 'video/webm', totalParts: 1, completedParts: [], status: 'completed', createdAt: new Date(now - 5 * MIN), updatedAt: new Date(now - 5 * MIN) });
  await autoDeclareQuietTakes(now + 2000);
  const tr = await db.collection('recordings').findOne({ _id: trashed._id });
  t('the server does not finish a part of a take in the Trash', !(tr?.takeParts ?? {})[String(other)]);
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'auto-declare: all passed\n');
    process.exit(failed ? 1 : 0);
  });
