/**
 * Standalone check for the render-enqueue state machine (Clipper slice 4).
 *
 *   run:  npx tsx src/controllers/__checks__/clip-render-enqueue.check.ts
 *   needs: a local mongod on :27017 and a reachable Redis (the queue is only
 *          constructed here, never processed).
 *
 * The property under test: POST /api/clips/:id/render flips the row to
 * 'rendering' BEFORE queueing, so a failure to queue must put it back. Without
 * that revert the row stays 'rendering' with no job to ever move it, and the
 * duplicate-press guard in the same handler then rejects every retry — stuck
 * permanently, not just until reload. Removing the revert fails case 2 and 3.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

async function main() {
  await openCheckDb('clip-render-enqueue');
  const { Clip } = await import('../../models/Clip');
  const queueMod = await import('../../queues/clipRenderQueue');
  const controller = await import('../clipController');

  const userId = new mongoose.Types.ObjectId();
  const mk = () => Clip.create({
    recordingId: new mongoose.Types.ObjectId(), projectId: new mongoose.Types.ObjectId(), userId,
    startSec: 1, endSec: 4, transcript: 't', title: 'stuck test',
    score: 50, signals: { paceRatio: 1, hookCount: 0, questionCount: 0, meanConfidence: 0.9, durationSec: 3 },
    status: 'suggested', detectorVersion: 'e2e-stuck',
  });

  // Simulate Redis being down at enqueue time. Patch the Bull queue's own
  // add() — reassigning the module export does nothing, because the controller
  // already holds a binding to the original function.
  const realAdd = queueMod.clipRenderQueue.add.bind(queueMod.clipRenderQueue);
  (queueMod.clipRenderQueue as any).add = async () => { throw new Error('Redis connection lost'); };

  // Call the controller directly: supertest isn't a dependency here, and the
  // handler is the unit under test — routing adds nothing to this assertion.
  const callRender = async (clipId: string, body: Record<string, unknown> = {}) => {
    let status = 0;
    const res: any = {
      status(code: number) { status = code; return res; },
      json() { return res; },
    };
    await controller.renderClipById(
      { params: { id: clipId }, body, user: { userId: String(userId) } } as any,
      res,
    );
    return { status };
  };

  let failures = 0;
  const ok = (n: string, c: boolean, d = '') => { c ? console.log(`  PASS ${n}`) : (failures++, console.log(`  FAIL ${n} ${d}`)); };

  const clip = await mk();
  const res = await callRender(String(clip._id));
  const after = await Clip.findById(clip._id);

  console.log('\n--- ENQUEUE FAILURE ---');
  console.log('  http:', res.status, ' status after:', after?.status);
  ok('responds 500', res.status === 500, String(res.status));
  ok('clip is NOT left rendering', after?.status !== 'rendering', String(after?.status));
  ok('clip is actionable again (back to suggested)', after?.status === 'suggested', String(after?.status));

  // And the retry must now be accepted rather than short-circuited.
  (queueMod.clipRenderQueue as any).add = realAdd;
  const res2 = await callRender(String(clip._id));
  const after2 = await Clip.findById(clip._id);
  console.log('\n--- RETRY AFTER RECOVERY ---');
  console.log('  http:', res2.status, ' status after:', after2?.status);
  ok('retry is accepted (202)', res2.status === 202, String(res2.status));
  ok('retry actually queued a render', after2?.status === 'rendering', String(after2?.status));

  console.log('\n--- cropBias range ---');
  const c2 = await mk();
  const bad = await callRender(String(c2._id), { cropBias: 999 });
  ok('out-of-range cropBias is rejected', bad.status === 400, String(bad.status));
  const good = await callRender(String(c2._id), { cropBias: 0.25 });
  ok('valid cropBias is accepted', good.status === 202, String(good.status));

  await Clip.deleteMany({ detectorVersion: 'e2e-stuck' });
  await queueMod.clipRenderQueue.close();
  await closeCheckDb();
  console.log(failures === 0 ? '\nSTUCK-PATH ALL PASS\n' : `\nFAILURES: ${failures}\n`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error('ERROR:', e); process.exit(1); });
