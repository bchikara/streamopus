/**
 * Automatic results respect the person's setting and the plan (services/tools/autoResults.ts,
 * services/autoTranscript.ts, services/tools/runTool.ts), against a real Mongo and a throwaway
 * redis-server (jobs are read from their queue, never run: PROCESS_ROLE=api).
 *
 *   run:   npx tsx src/services/tools/__checks__/auto-results-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database, dropped at the end) and redis-server.
 *
 * Asserts: a finished take of an owner with the setting on starts its transcript once (one job;
 * a second "part settled" call adds none); with the setting off nothing starts and the button stays;
 * over the plan's AI time (USAGE_ENFORCE on) it is refused, nothing is queued and the take goes back to
 * 'pending'; an added file of an owner with the setting off settles as skipped with the reason, and
 * over the plan as refused; a tool pressed over the plan answers 402 and queues nothing; the
 * setting round-trips (unset = on); the Uploads show is made once and found again.
 */
import type { Types } from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { throwawayRedis } from '../../publicApi/__checks__/harness';

process.env.MONGODB_URI = checkDbUri('auto-results');
process.env.PROCESS_ROLE = 'api';
process.env.USAGE_ENFORCE = 'true';
process.env.UPLOAD_AUTO_TRANSCRIBE = 'true';
process.env.TRANSCRIBE_PROVIDER = 'local';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  try { await run(); } finally { redis.kill(); }
}

async function run(): Promise<void> {
  await openCheckDb('auto-results');
  const mongoose = (await import('mongoose')).default;
  const { maybeAutoResultsForTake, autoResultsOn, setAutoResults } = await import('../autoResults');
  const { maybeAutoTranscribe } = await import('../../autoTranscript');
  const { runTool } = await import('../runTool');
  const { uploadsShowFor } = await import('../uploadsShow');
  const { transcriptionQueue } = await import('../../../queues/transcriptionQueue');
  const { usageReport, period } = await import('../../usage');
  const { configured } = await import('../../aiProviders');
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const id = () => new mongoose.Types.ObjectId();
  t('transcription provider counts as set up for this check', configured('transcribe'));

  const owner = async (over: boolean): Promise<Types.ObjectId> => {
    const u = id();
    await db.collection('users').insertOne({ _id: u, email: `${u}@example.test`, name: 'Owner', plan: 'free', createdAt: new Date() });
    if (over) {
      const limit = (await usageReport(String(u))).ai.limitSeconds;
      await db.collection('usages').insertOne({ userId: u, period: period(), aiSeconds: limit });
    }
    return u;
  };
  const take = async (userId: Types.ObjectId, upload = false): Promise<string> => {
    const show = id(); const rec = id();
    await db.collection('projects').insertOne({ _id: show, userId, name: 'Show', recordings: [rec], edits: [], exports: [], createdAt: new Date() });
    await db.collection('recordings').insertOne({
      _id: rec, projectId: show, name: 'Take', duration: 600, status: 'ready', transcriptStatus: 'pending', tracks: [], trackIds: [], createdAt: new Date(),
      ...(upload ? { prep: { state: 'ready', editable: true, step: 'done', transcript: 'waiting' } } : {}),
    });
    await db.collection('tracks').insertOne({ recordingId: rec, participantId: userId, sourceId: 'mic-1', sourceType: 'mic', type: 'audio', status: 'ready', s3Key: `k/${rec}.wav`, format: 'audio/wav', duration: 600, size: 1, createdAt: new Date() });
    return String(rec);
  };
  const jobsFor = async (rid: string) => (await transcriptionQueue.getJobs(['waiting', 'delayed', 'active'])).filter((j) => j?.data?.recordingId === rid).length;
  const statusOf = async (rid: string) => db.collection('recordings').findOne({ _id: new mongoose.Types.ObjectId(rid) });

  // Setting round trip.
  const a = await owner(false);
  t('on by default', await autoResultsOn(String(a)));
  await setAutoResults(String(a), false);
  t('turned off', !(await autoResultsOn(String(a))));
  await setAutoResults(String(a), true);
  t('turned on again (field cleared)', await autoResultsOn(String(a)));

  // Studio take, on, within the plan: started once.
  const r1 = await take(a);
  t('take: started', (await maybeAutoResultsForTake(r1)) === 'started');
  t('take: one transcription job', (await jobsFor(r1)) === 1);
  t('take: a second settle starts nothing', (await maybeAutoResultsForTake(r1)) === 'skipped' && (await jobsFor(r1)) === 1);

  // Studio take, setting off.
  const b = await owner(false);
  await setAutoResults(String(b), false);
  const r2 = await take(b);
  t('take, off: skipped', (await maybeAutoResultsForTake(r2)) === 'skipped');
  t('take, off: nothing queued, button stays', (await jobsFor(r2)) === 0 && (await statusOf(r2))?.transcriptStatus === 'pending');

  // Studio take, over the plan's AI time.
  const c = await owner(true);
  const r3 = await take(c);
  t('take, over plan: refused', (await maybeAutoResultsForTake(r3)) === 'refused');
  t('take, over plan: nothing queued, back to pending', (await jobsFor(r3)) === 0 && (await statusOf(r3))?.transcriptStatus === 'pending');

  // Added file, setting off / over the plan.
  const r4 = await take(b, true);
  await maybeAutoTranscribe(r4);
  const s4 = await statusOf(r4);
  t('upload, off: skipped with the reason', s4?.prep?.transcript === 'skipped' && /Settings/.test(String(s4?.prep?.transcriptNote)) && (await jobsFor(r4)) === 0);
  const r5 = await take(c, true);
  await maybeAutoTranscribe(r5);
  t('upload, over plan: refused', (await statusOf(r5))?.prep?.transcript === 'refused' && (await jobsFor(r5)) === 0);
  const r6 = await take(a, true);
  await maybeAutoTranscribe(r6);
  t('upload, on: started', (await statusOf(r6))?.prep?.transcript === 'started' && (await jobsFor(r6)) === 1);

  // A tool pressed over the plan.
  const r7 = await take(c);
  const pressed = await runTool(r7, String(c), 'clips');
  t('tool over plan: 402, nothing queued', !pressed.ok && pressed.status === 402 && (await jobsFor(r7)) === 0, JSON.stringify(pressed));
  const ok = await runTool(r1, String(a), 'clips');
  t('tool while the transcript is written: waits', ok.ok && ok.step === 'wait' && (await jobsFor(r1)) === 1);
  t('tool on another person\'s take: not found', !(await runTool(r1, String(b), 'transcript')).ok);

  // Uploads show.
  const first = await uploadsShowFor(String(a));
  const again = await uploadsShowFor(String(a));
  t('uploads show made once', Boolean(first) && first?.id === again?.id && first?.name === 'Uploads');

  await transcriptionQueue.close();
  await closeCheckDb();
}

main()
  .then(() => {
    process.stdout.write(`${failed ? 'FAIL' : 'ok'} auto-results-db\n`);
    process.exit(failed ? 1 : 0);
  })
  .catch((error: unknown) => { process.stdout.write(`FAIL auto-results-db crashed: ${String(error)}\n`); process.exit(1); });
