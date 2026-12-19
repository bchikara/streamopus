/**
 * "Ask the editor" against a real Mongo, through the services:
 *  - a rule command ("cut the first 5 seconds") makes one validated proposal and a stored run;
 *  - an open request with no model set up is honestly "coming soon" and stores nothing;
 *  - with a fake model: an out-of-range suggestion is dropped, the usage row is
 *    held under the run until the person applies, then counted once;
 *  - held answers count towards the monthly cap (many unapplied runs hit it), at most
 *    MAX_OPEN_AI_RUNS are held at once, one older than the hold window is refunded
 *    (no longer counts, can never be counted later), an applied one stays counted;
 *  - applying names only the run's own proposal ids, only by the asker, on that edit;
 *  - the applied run is a line of the AI activity log ("Editor").
 *
 *   run:   npx tsx src/services/editAssist/__checks__/edit-assist-db.check.ts
 *   needs: a local mongod (a database of its own, utils/__checks__/checkDb).
 */
import dotenv from 'dotenv';
// Never the real Anthropic API, even from a checkout whose backend/.env holds a key (dotenv keeps a set value).
process.env.ANTHROPIC_API_KEY = '';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { Seeder, check, finish, id } from '../../__checks__/accountSeed';

type Id = mongoose.Types.ObjectId;

async function load() {
  const P = await import('../../../models/Project');
  return {
    User: (await import('../../../models/User')).default, Workspace: (await import('../../../models/Workspace')).Workspace,
    Project: P.Project, Recording: P.Recording, Edit: P.Edit, Transcript: (await import('../../../models/Transcript')).Transcript,
    Run: (await import('../../../models/EditAssistRun')).EditAssistRun, Usage: (await import('../../../models/LlmUsage')).LlmUsage,
    env: (await import('../../../config/env')).env, llm: await import('../../llm'), plans: await import('../../../config/plans'),
    run: await import('../run'), dev: await import('../devModel'), source: await import('../../editSource'), list: await import('../../aiActivity/list'),
  };
}
type M = Awaited<ReturnType<typeof load>>;

const SENTENCES = ['Hey there how was the weekend?', 'Good thanks and you?', 'Fine fine.', 'Today we cover pricing for the product.', 'The pro plan costs twenty dollars.', 'My cat once ate a whole sandwich.', 'Thanks for listening.'];

function words(): Array<{ start: number; end: number; text: string; confidence: number; speaker: string }> {
  const out: Array<{ start: number; end: number; text: string; confidence: number; speaker: string }> = [];
  let t = 0;
  for (const s of SENTENCES) {
    for (const w of s.split(' ')) { out.push({ start: t, end: Math.round((t + 0.35) * 1000) / 1000, text: w, confidence: 0.9, speaker: 'A' }); t = Math.round((t + 0.4) * 1000) / 1000; }
    t += 0.6;
  }
  return out;
}

interface W { owner: Id; other: Id; ws: Id; show: Id; take: Id; edit: Id }

async function world(seed: Seeder, m: M): Promise<W> {
  const [owner, other, ws] = [id(), id(), id()];
  for (const [u, n] of [[owner, 'Owner'], [other, 'Other']] as Array<[Id, string]>) {
    await seed.put(m.User, { _id: u, name: n, email: `${n.toLowerCase()}-${String(u)}@cue.check`, provider: 'local', currentWorkspaceId: ws });
  }
  await seed.put(m.Workspace, { _id: ws, name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: other, role: 'editor' }] });
  const show = await seed.put(m.Project, { userId: owner, workspaceId: ws, name: 'Show', recordings: [], edits: [], exports: [] });
  const take = await seed.put(m.Recording, { projectId: show, name: 'Take', duration: 30, status: 'ready', tracks: [], participants: [], trackIds: [], deletedAt: null });
  const w = words();
  await seed.put(m.Transcript, { recordingId: take, language: 'en', fullText: SENTENCES.join(' '), words: w, duration: 30, status: 'completed' });
  const edit = await seed.put(m.Edit, { projectId: show, recordingId: take, userId: owner, name: 'My cut', rev: 0, doc: { v: 1 }, deletedAt: null });
  return { owner, other, ws, show, take, edit };
}

async function rec(m: M, w: W) {
  const r = await m.source.ownedRecording(String(w.take), String(w.owner));
  if (!r) throw new Error('take not readable');
  return r;
}

async function rulesStep(m: M, w: W): Promise<void> {
  const r = await rec(m, w);
  const edit = { _id: w.edit, name: 'My cut' };
  const cut = await m.run.askAssist(String(w.owner), edit, r, 'cut the first 5 seconds of small talk');
  const p = cut.proposals[0];
  check(cut.source === 'rules' && cut.proposals.length === 1 && p.kind === 'cut' && p.ranges[0].start === 0 && p.ranges[0].end > 4 && p.ranges[0].end < 7, 'cut the first N seconds: one cut ending at a sentence start', cut);
  check(Boolean(cut.runId) && Boolean(await m.Run.exists({ _id: cut.runId, userId: w.owner })), 'the run is stored');
  const open = await m.run.askAssist(String(w.owner), edit, r, 'remove the tangents');
  check(open.source === 'none' && open.proposals.length === 0 && /coming soon to Cue/.test(open.note ?? '') && open.runId === null, 'no model: an open request is "coming soon" and nothing is stored', open);
  let refused = 0;
  await m.run.askAssist(String(w.owner), edit, r, '   ').catch((e: { status?: number }) => { refused = e.status ?? 0; });
  check(refused === 400, 'an empty request is refused');
}

async function aiStep(m: M, w: W): Promise<void> {
  const r = await rec(m, w);
  const owner = String(w.owner);
  m.dev.setFakeModel(owner, { suggestions: [
    { kind: 'cut', from: 5, to: 5, title: 'Cat story', why: 'A tangent' },
    { kind: 'cut', from: 2, to: 4000, title: 'Out of range', why: 'Invented' },
  ] });
  const ai = await m.run.askAssist(owner, { _id: w.edit, name: 'My cut' }, r, 'remove the tangents');
  m.dev.setFakeModel(owner, null);
  check(ai.source === 'ai' && ai.proposals.length === 1 && ai.dropped === 1 && ai.proposals[0].title === 'Cat story', 'the AI suggestion pointing outside the take is dropped', ai);
  check(/sandwich/.test(ai.proposals[0].quote), 'the before text comes from the words', ai.proposals[0].quote);
  const rows = await m.Usage.find({ userId: w.owner, feature: 'edit-assist' }).lean();
  check(rows.length === 1 && rows[0].counted === false && rows[0].pending === ai.runId, 'usage is held uncounted under the run', rows);

  const asOther = await m.run.markApplied(String(w.other), String(w.edit), ai.runId, ['p1']).catch((e: { status?: number }) => e.status);
  check(asOther === 404, 'someone else cannot apply the run', asOther);
  const unknown = await m.run.markApplied(owner, String(w.edit), ai.runId, ['p1', 'p9']).catch((e: { status?: number }) => e.status);
  check(unknown === 400, 'ids outside the proposals are refused', unknown);
  const wrongEdit = await m.run.markApplied(owner, String(id()), ai.runId, ['p1']).catch((e: { status?: number }) => e.status);
  check(wrongEdit === 404, 'only on its own edit', wrongEdit);
  const done = await m.run.markApplied(owner, String(w.edit), ai.runId, ['p1']);
  check(done.applied === 1 && done.counted === 1, 'applying counts the usage', done);
  const again = await m.run.markApplied(owner, String(w.edit), ai.runId, ['p1']);
  check(again.applied === 0 && again.counted === 0, 'applying twice changes nothing', again);
  const after = await m.Usage.findOne({ userId: w.owner, feature: 'edit-assist' }).lean();
  check(after?.counted === true && after.pending === undefined, 'counted once, key removed', after);

  const page = await m.list.listAiActivity(owner, { kind: 'edits' });
  const line = page.entries[0];
  check(page.entries.length === 1 && line.worker === 'Editor' && /Applied 1 of 1/.test(line.title) && /remove the tangents/.test(line.detail ?? ''), 'the applied run is in the AI activity log', page.entries);
  const all = await m.list.listAiActivity(owner, {});
  check(all.entries.some((e) => e.kind === 'edits'), 'and in the full log');
}

async function heldRow(m: M, w: W, key: string, costUsd: number, ageMs = 0): Promise<void> {
  await m.Usage.create({ userId: w.owner, feature: 'edit-assist', llmModel: 'fake', inputTokens: 1, outputTokens: 1, costUsd, counted: false, pending: key, createdAt: new Date(Date.now() - ageMs) });
}

async function askFake(m: M, w: W): Promise<number> {
  const r = await rec(m, w);
  m.dev.setFakeModel(String(w.owner), { suggestions: [{ kind: 'cut', from: 5, to: 5, title: 'Cat story', why: 'A tangent' }] });
  try {
    await m.run.askAssist(String(w.owner), { _id: w.edit, name: 'My cut' }, r, 'remove the tangents');
    return 200;
  } catch (e) {
    return (e as { status?: number }).status ?? 500;
  } finally {
    m.dev.setFakeModel(String(w.owner), null);
  }
}

async function capStep(m: M, w: W): Promise<void> {
  const owner = String(w.owner);
  await m.Usage.deleteMany({ userId: w.owner });
  await m.Usage.create({ userId: w.owner, feature: 'edit-assist', llmModel: 'fake', inputTokens: 1, outputTokens: 1, costUsd: 0.1, counted: true });
  await heldRow(m, w, 'k1', 0.2);
  await heldRow(m, w, 'k-old', 5, m.llm.PENDING_HOLD_MS + 60_000);
  const spent = await m.llm.aiWritingSpentUsd(owner);
  check(Math.abs(spent - 0.3) < 1e-9, 'held answers count towards the cap; one past the hold window does not (refunded)', spent);
  check(await m.llm.releaseStalePending(owner) === 1 && await m.llm.countPending(owner, 'k-old') === 0, 'a refunded answer can never be counted later');
  check(Math.abs(await m.llm.aiWritingSpentUsd(owner) - 0.3) < 1e-9, 'the applied one stays counted after the refund sweep');

  const enforce = m.env.USAGE_ENFORCE;
  (m.env as { USAGE_ENFORCE: boolean }).USAGE_ENFORCE = true;
  try {
    // The owner is on the trial (no free plan since 2026-12-19).
    await heldRow(m, w, 'k2', m.plans.PLANS.trial.aiWritingUsd);
    check(await askFake(m, w) === 402, 'many unapplied runs reach the plan cap: the next ask is refused');
  } finally {
    (m.env as { USAGE_ENFORCE: boolean }).USAGE_ENFORCE = enforce;
  }
  await m.Usage.deleteMany({ userId: w.owner });
  for (let i = 0; i < m.run.MAX_OPEN_AI_RUNS; i++) await heldRow(m, w, `open-${i}`, 0);
  check(await askFake(m, w) === 429, 'at most MAX_OPEN_AI_RUNS unapplied answers held at once');
  await m.Usage.updateMany({ userId: w.owner }, { $set: { createdAt: new Date(Date.now() - m.llm.PENDING_HOLD_MS - 60_000) } });
  check(await askFake(m, w) === 200, 'once they are past the window, asking works again');
}

async function main(): Promise<void> {
  await openCheckDb('edit-assist-db');
  const seed = new Seeder();
  const m = await load();
  await Promise.all([m.Run.init(), m.Usage.init()]);
  try {
    const w = await world(seed, m);
    await rulesStep(m, w);
    await aiStep(m, w);
    await capStep(m, w);
    await m.Run.deleteMany({ editId: w.edit });
    await m.Usage.deleteMany({ userId: w.owner });
  } finally {
    await seed.cleanUp();
    await closeCheckDb();
  }
  finish();
}

main().catch((e: unknown) => {
  process.stdout.write(`FAIL crashed ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
