/**
 * The hot queries the load test (docs/LOAD_TEST.md, 2026-12-10) found scanning
 * whole collections, checked against a real Mongo with `explain`: each must
 * use its index and never fall back to a collection scan (or, for the clips
 * list, an in-memory sort).
 *
 * - the personal workspace lookup on every signed-in request (models/Workspace.ts personalOfFilter)
 * - the invite-reminder loop's scheduled sessions in a date window (services/inviteReminders.ts)
 * - Today's suggested clips, best first (controllers/clipController.ts listClips)
 * - backup-copy retention (services/backupCopy/retention.ts)
 * - export recovery (queues/editExportQueue.ts)
 *
 *   run:   npx tsx src/services/__checks__/load-query-plans-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server, default localhost:27017); its own database.
 */
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`  ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`  FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

/** Every stage name in an explain's winning plan (SUBPLAN and OR branches included). */
function stagesOf(plan: unknown, out: string[] = []): string[] {
  if (!plan || typeof plan !== 'object') return out;
  const p = plan as { stage?: unknown; inputStage?: unknown; inputStages?: unknown[] };
  if (typeof p.stage === 'string') out.push(p.stage);
  stagesOf(p.inputStage, out);
  for (const s of p.inputStages ?? []) stagesOf(s, out);
  return out;
}

function winning(explained: unknown): unknown {
  return (explained as { queryPlanner?: { winningPlan?: unknown } }).queryPlanner?.winningPlan;
}

async function main(): Promise<void> {
  process.env.MONGODB_URI = checkDbUri('load-query-plans');
  await openCheckDb('load-query-plans');
  const { Workspace, personalOfFilter } = await import('../../models/Workspace');
  const { default: Session } = await import('../../models/Session');
  const { Clip } = await import('../../models/Clip');
  const { Recording, Export } = await import('../../models/Project');
  for (const m of [Workspace, Session, Clip, Recording, Export]) await (m as unknown as { init(): Promise<unknown> }).init();

  const me = new mongoose.Types.ObjectId();
  const ws = await Workspace.find(personalOfFilter(me)).limit(1).explain();
  const wsStages = stagesOf(winning(ws));
  check(wsStages.includes('IXSCAN') && !wsStages.includes('COLLSCAN'), 'personal workspace lookup uses the personalOf index', wsStages);
  const plain = stagesOf(winning(await Workspace.find({ personalOf: me }).limit(1).explain()));
  check(plain.includes('COLLSCAN'), 'a plain { personalOf } query still cannot use the partial index (why personalOfFilter exists)', plain);

  const now = new Date();
  const reminders = stagesOf(winning(await Session.find({ status: 'scheduled', date: { $gte: now, $lte: new Date(now.getTime() + 86_400_000) }, 'invitees.invitedAt': { $exists: true } }).explain()));
  check(reminders.includes('IXSCAN') && !reminders.includes('COLLSCAN'), 'invite reminders read scheduled sessions by index', reminders);

  const clips = stagesOf(winning(await Clip.find({ userId: me, status: 'suggested', kind: { $ne: 'audiogram' } }).sort({ score: -1, createdAt: -1 }).limit(200).explain()));
  check(clips.includes('IXSCAN') && !clips.includes('SORT') && !clips.includes('COLLSCAN'), "Today's suggested clips come in index order (no in-memory sort)", clips);

  const backup = stagesOf(winning(await Recording.find({ 'backupCopy.pieces': { $elemMatch: { deleteAfter: { $lte: now }, deleted: { $ne: true } } } }).explain()));
  check(backup.includes('IXSCAN') && !backup.includes('COLLSCAN'), 'backup-copy retention reads only takes with pieces', backup);

  const quiet = new Date(now.getTime() - 600_000);
  const exportsPlan = stagesOf(winning(await Export.find({ $or: [{ status: 'rendering', heartbeatAt: { $lt: quiet } }, { status: 'queued', createdAt: { $lt: quiet } }] }).explain()));
  check(exportsPlan.includes('IXSCAN') && !exportsPlan.includes('COLLSCAN'), 'export recovery reads queued and rendering exports by index', exportsPlan);

  await closeCheckDb();
  process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (error: Error) => {
  process.stdout.write(`FAIL ${error.stack ?? error.message}\n`);
  await closeCheckDb().catch(() => undefined);
  process.exit(1);
});
