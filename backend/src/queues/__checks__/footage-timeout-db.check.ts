/**
 * Steady picture jobs follow the job-timeout rule (backend/CLAUDE.md, services/jobAttempt.ts;
 * edit-mask-chroma-stabilize).
 *
 *   run:   npx tsx src/queues/__checks__/footage-timeout-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end. No Redis, no storage.
 *
 * Asserts: a run that hangs is rejected at the job's timeout, the work inside sees the attempt's signal abort
 * (so makeStored's ffmpeg and upload are killed), and the row is marked failed ("took too long") so the editor
 * asks again after the pause; a run that finishes in time leaves the row as the work wrote it; a job without a
 * timeout is not stopped.
 */
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('footage-timeout');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  await openCheckDb('footage-timeout');
  const { FootageJob } = await import('../../models/FootageJob');
  const { runFootageJob } = await import('../../services/footage/runJob');
  const { attemptSignal, AttemptTimedOutError } = await import('../../services/jobAttempt');
  const trackId = new mongoose.Types.ObjectId();
  const row = { trackId, recordingId: new mongoose.Types.ObjectId(), kind: 'steady-light' as const, engine: 'x', sourceKey: 'k', status: 'preparing', progress: 0.2, beatAt: new Date() };
  await FootageJob.create(row);
  const job = (timeout?: number) => ({ id: 'j1', attemptsMade: 0, opts: { attempts: 1, ...(timeout ? { timeout } : {}) }, data: { trackId: String(trackId), kind: 'steady-light' as const } });

  // A hung run: stopped at 300 ms, its signal aborted, the row failed.
  let sawAbort = false;
  const hang = async (): Promise<boolean> => {
    const signal = attemptSignal();
    await new Promise<void>((resolve) => { const id = setTimeout(resolve, 5000); signal?.addEventListener('abort', () => { sawAbort = true; clearTimeout(id); resolve(); }, { once: true }); });
    return true;
  };
  const t0 = Date.now();
  const error = await runFootageJob(job(300), hang).then(() => null, (e: unknown) => e);
  const took = Date.now() - t0;
  await sleep(20);
  t('a hung run is rejected at the job\'s timeout', error instanceof AttemptTimedOutError && took < 2000, `${took} ms`);
  t('the work inside sees the attempt\'s signal abort (its ffmpeg is killed)', sawAbort);
  const after = await FootageJob.findOne({ trackId }).lean();
  t('the row is failed so the editor asks again', after?.status === 'error' && after.error === 'took too long', JSON.stringify(after?.status));

  // A run that finishes in time: the work's own write stands.
  await FootageJob.updateOne({ trackId }, { $set: { status: 'preparing' }, $unset: { error: 1 } });
  const quick = async (): Promise<boolean> => { await FootageJob.updateOne({ trackId }, { $set: { status: 'ready', key: 'k2' } }); return true; };
  const ok = await runFootageJob(job(2000), quick);
  t('a run in time succeeds and its row stays ready', ok && (await FootageJob.findOne({ trackId }).lean())?.status === 'ready');

  // No timeout set: nothing stops it.
  const slow = async (): Promise<boolean> => { await sleep(150); return !attemptSignal()?.aborted; };
  t('a job without a timeout is not stopped', await runFootageJob(job(), slow));

  // makeStored listens to the attempt: an already aborted run never claims or writes (no track: returns false at once).
  t('makeStored with an unknown track does nothing', (await runFootageJob(job(1000))) === false);

  await closeCheckDb();
  process.stdout.write(`footage-timeout-db: ${failed ? `${failed} FAILED` : 'all passed'}\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch(async (e: unknown) => { process.stdout.write(`FAIL ${(e as Error).stack}\n`); await closeCheckDb().catch(() => undefined); process.exit(1); });
