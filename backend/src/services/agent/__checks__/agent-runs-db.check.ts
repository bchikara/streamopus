/**
 * Ask Cue runs end to end over HTTP with a fake model (no Anthropic call):
 *  - POST /api/agent/runs answers at once; the run lists, reads clips,
 *    drafts a post and prepares a schedule through the real routes; the row
 *    records each step, the draft and the approval (with its token only to
 *    the person); nothing is posted until the approval is redeemed;
 *  - one run at a time per person; another person cannot read or stop it;
 *  - stop ends a running run and refunds it; the events stream sends a
 *    snapshot then progress then end; a run a crash left active is closed;
 *  - (agent-budget-meter) the estimate is held at start, every turn is
 *    metered under `agent` and always counts against the pool; a run counts
 *    as a task once a tool call worked, so a Stop or a timeout after work
 *    still counts (and expires its approvals; drafts are marked), while a
 *    run refused or stopped before any work does not; every started run
 *    counts toward the day's cap; with USAGE_ENFORCE the allowance, the
 *    daily cap, the AI pool and read-only accounts refuse a new run (402).
 *
 *   run:   npx tsx src/services/agent/__checks__/agent-runs-db.check.ts
 *   needs: CHECK_MONGO_URI and redis-server (throwaway ones).
 */
import mongoose from 'mongoose';
import { check, finish, throwawayRedis, until } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { asPerson, checkEnv, reservePort, seed, startApp, type Seed } from './agentHarness';
import { lastResults, policy, say, scripted } from '../__eval__/fakeModel';
import { flagshipJob } from '../__eval__/policies';
import type { AgentModel } from '../types';
import type { RunBudget, RunDeps } from '../runs';

checkEnv('cue-agent-runs-check');
process.env.USAGE_ENFORCE = 'true';

let port = 0;
type Run = { id: string; status: string; steps: Array<{ kind: string; tool?: string; ok?: boolean }>; drafts: Array<{ fromStoppedRun?: boolean }>; approvals: Array<{ id: string; token?: string; status: string }>; counted: boolean; finalText: string; estimateUsd: number };

async function useDeps(model: AgentModel, budget?: RunBudget, limits?: RunDeps['limits']): Promise<void> {
  const { setRunDepsForChecks } = await import('../../../controllers/agentRunController');
  const { loopbackApi } = await import('../internalApi');
  const { mongoBudget } = await import('../budget');
  const deps: RunDeps = { available: true, model, modelId: 'claude-sonnet-5-5', budget: budget ?? mongoBudget, apiFor: (u, r) => loopbackApi({ userId: u, runId: r }), ...(limits ? { limits } : {}) };
  setRunDepsForChecks(deps);
}

async function waitRun(userId: string, id: string): Promise<Run> {
  let run: Run | null = null;
  await until(async () => { run = (await asPerson(port, userId, 'GET', `/api/agent/runs/${id}`)).body.run as Run; return run.status !== 'running'; }, 15_000);
  return run!;
}

/** A model that waits (a slow turn) until stopped. */
const slowModel: AgentModel = (_req, signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); });

async function flagship(s: Seed): Promise<string> {
  await useDeps(policy(flagshipJob()).model);
  const { SocialPost } = await import('../../../models/SocialPost');
  const before = await SocialPost.countDocuments({});
  const start = await asPerson(port, s.owner, 'POST', '/api/agent/runs', { task: 'Make a post from my best clip of the last episode and schedule it for tomorrow.' });
  check(start.status === 202 && (start.body.run as Run).status === 'running', 'start answers at once with the run', start.body);
  const run = await waitRun(s.owner, (start.body.run as Run).id);
  const tools = run.steps.filter((x) => x.kind === 'tool').map((x) => x.tool);
  check(run.status === 'done' && JSON.stringify(tools) === JSON.stringify(['recordings_list', 'clips_list', 'accounts_list', 'posts_draft', 'posts_schedule']), 'the flagship job runs through the real routes', { status: run.status, tools });
  check(run.drafts.length === 1 && run.approvals.length === 1 && run.approvals[0].status === 'pending' && Boolean(run.approvals[0].token), 'one draft and one pending approval (token to the person)');
  check(run.steps.some((x) => x.kind === 'approval'), 'the approval is a step');
  check((await SocialPost.countDocuments({})) === before, 'nothing was posted by the run');
  check(run.counted && run.finalText.length > 0 && !/https?:/.test(run.finalText), 'counted as a task; plain-text answer');
  const other = await asPerson(port, s.editor, 'GET', `/api/agent/runs/${run.id}`);
  check(other.status === 404 && (await asPerson(port, s.editor, 'POST', `/api/agent/runs/${run.id}/stop`)).status === 404, 'another person cannot read or stop it');
  const ok = await asPerson(port, s.owner, 'POST', `/api/agent/confirmations/${run.approvals[0].id}/confirm`, { token: run.approvals[0].token });
  check(ok.status === 200 && (await SocialPost.countDocuments({})) === before + 1, 'the person\'s click schedules it', ok.body);
  const list = await asPerson(port, s.owner, 'GET', '/api/agent/runs');
  check(Array.isArray(list.body.runs) && (list.body.runs as Array<{ id: string }>)[0].id === run.id, 'the run is listed, newest first');
  return run.id;
}

async function stopAndStream(s: Seed): Promise<void> {
  await useDeps(slowModel);
  const start = await asPerson(port, s.owner, 'POST', '/api/agent/runs', { task: 'Draft posts for every clip' });
  const id = (start.body.run as Run).id;
  check((await asPerson(port, s.owner, 'POST', '/api/agent/runs', { task: 'Another task' })).status === 409, 'one run at a time');
  const { generateAccessToken } = await import('../../../utils/jwt');
  const User = (await import('../../../models/User')).default;
  const res = await fetch(`http://127.0.0.1:${port}/api/agent/runs/${id}/events`, { headers: { authorization: `Bearer ${generateAccessToken((await User.findById(s.owner))!)}` } });
  const reader = res.body!.getReader();
  const stop = await asPerson(port, s.owner, 'POST', `/api/agent/runs/${id}/stop`);
  let text = '';
  for (let i = 0; i < 20 && !text.includes('event: end'); i++) { const c = await reader.read(); if (c.done) break; text += Buffer.from(c.value).toString('utf8'); }
  check(stop.status === 200 && res.headers.get('content-type')?.startsWith('text/event-stream') === true && text.includes('event: snapshot') && text.includes('event: end'), 'events: snapshot, then end when stopped', text.slice(0, 200));
  const run = await waitRun(s.owner, id);
  check(run.status === 'stopped' && !run.counted, 'stopped before any tool call: not counted as a task');
  const { LlmUsage } = await import('../../../models/LlmUsage');
  check((await LlmUsage.countDocuments({ pending: `agent-hold:${id}` })) === 0, 'the hold is released on stop');
}

/** The flagship job up to a prepared approval, then a turn that waits until stopped (or the run's time ends). */
function workThenWait(): AgentModel {
  const job = flagshipJob();
  return policy((turn, messages) => {
    if (lastResults(messages).some((r) => r.content.includes('waiting_for_approval'))) return { content: [], stopReason: 'wait', model: 'claude-sonnet-5-5', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    return job(turn, messages);
  }).model;
}

/** A model that waits for the stop on the turn after the approval. */
function blockingAfterApproval(): AgentModel {
  const inner = workThenWait();
  return async (req, signal) => {
    const r = await inner(req, signal);
    if (r.stopReason !== 'wait') return r;
    return new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); });
  };
}

async function earlyEndAfterWork(s: Seed, how: 'stop' | 'timeout'): Promise<void> {
  const { AgentConfirmation } = await import('../../../models/AgentConfirmation');
  const { LlmUsage } = await import('../../../models/LlmUsage');
  const { SocialPost } = await import('../../../models/SocialPost');
  await useDeps(blockingAfterApproval(), undefined, how === 'timeout' ? { runTimeoutMs: 4_000 } : undefined);
  const start = await asPerson(port, s.owner, 'POST', '/api/agent/runs', { task: 'Schedule my best clip, then think' });
  const id = (start.body.run as Run).id;
  await until(async () => Boolean(await AgentConfirmation.exists({ runId: id })), 10_000);
  if (how === 'stop') await asPerson(port, s.owner, 'POST', `/api/agent/runs/${id}/stop`);
  const run = await waitRun(s.owner, id);
  check(run.status === (how === 'stop' ? 'stopped' : 'timeout') && run.counted, `${how} after work: counted as a task`, { status: run.status, counted: run.counted });
  const turns = await LlmUsage.find({ pending: { $exists: false }, feature: 'agent', createdAt: { $gte: new Date(Date.now() - 60_000) } }).lean<Array<{ counted?: boolean }>>();
  check((await LlmUsage.countDocuments({ pending: { $in: [`agent:${id}`, `agent-hold:${id}`] } })) === 0 && turns.length > 0 && turns.every((t) => t.counted), `${how}: every turn used counts against the pool; only the hold comes back`);
  const approvals = await AgentConfirmation.find({ runId: id }).lean<Array<{ status: string; _id: unknown }>>();
  check(approvals.length === 1 && approvals.every((a) => a.status === 'expired'), `${how}: its waiting approvals expired`, approvals.map((a) => a.status));
  check(run.drafts.length === 1 && run.drafts.every((d) => d.fromStoppedRun === true), `${how}: drafts stay, marked as from a stopped task`);
  const before = await SocialPost.countDocuments({});
  const got = (await asPerson(port, s.owner, 'GET', `/api/agent/runs/${id}`)).body.run as Run;
  check(got.approvals.every((a) => !a.token), `${how}: no approval token is offered`);
  const { confirmToken } = await import('../confirm');
  const row = (await AgentConfirmation.findById(approvals[0]._id))!;
  const late = await asPerson(port, s.owner, 'POST', `/api/agent/confirmations/${String(row._id)}/confirm`, { token: confirmToken(String(row._id), s.owner, row.argsHash) });
  check(late.status >= 400 && (await SocialPost.countDocuments({})) === before, `${how}: approving later does nothing`, late.status);
}

async function refusedAtStart(s: Seed): Promise<void> {
  const { LlmUsage } = await import('../../../models/LlmUsage');
  await useDeps(scripted([{ ...say('I cannot help with that.'), stopReason: 'refusal' }]).model);
  const start = await asPerson(port, s.owner, 'POST', '/api/agent/runs', { task: 'Something it declines' });
  const id = (start.body.run as Run).id;
  const run = await waitRun(s.owner, id);
  const since = new Date(Date.now() - 20_000);
  const turns = await LlmUsage.find({ feature: 'agent', createdAt: { $gte: since } }).sort({ _id: -1 }).limit(1).lean<Array<{ counted?: boolean; pending?: string }>>();
  check(run.status === 'refused' && !run.counted, 'refused before any tool call: not counted as a task');
  check(turns[0]?.counted === true && !turns[0].pending, 'its tokens still count against the pool');
}

async function staleRun(s: Seed): Promise<void> {
  const { AgentRun } = await import('../../../models/AgentRun');
  const id = new mongoose.Types.ObjectId();
  await AgentRun.create({ _id: id, userId: new mongoose.Types.ObjectId(s.editor), workspaceId: s.ws, task: 'old', active: true, llmModel: 'm', startedAt: new Date(Date.now() - 3600_000), purgeAt: new Date(Date.now() + 86_400_000) });
  const r = await asPerson(port, s.editor, 'GET', `/api/agent/runs/${id}`);
  check((r.body.run as Run).status === 'failed', 'a run a crash left active is closed as failed', r.body);
}

async function budget(s: Seed, firstRun: string): Promise<void> {
  const { LlmUsage } = await import('../../../models/LlmUsage');
  const rows = await LlmUsage.find({ feature: 'agent', pending: { $exists: false } }).lean<Array<{ counted?: boolean; costUsd: number }>>();
  check(rows.length >= 5 && rows.filter((r) => r.counted).length >= 5, 'every turn of the finished run metered under agent and counted', rows.length);
  const holds = await LlmUsage.countDocuments({ pending: `agent-hold:${firstRun}` });
  check(holds === 0, 'the hold of a finished run is released');
  const u = await asPerson(port, s.owner, 'GET', '/api/agent/usage');
  const usage = u.body.usage as { tasksUsed: number; tasksAllowed: number; tasksLeft: number; estimateUsd: number } | undefined;
  const { AgentRun } = await import('../../../models/AgentRun');
  const startedToday = await AgentRun.countDocuments({ userId: new mongoose.Types.ObjectId(s.owner) });
  const counted = await AgentRun.countDocuments({ userId: new mongoose.Types.ObjectId(s.owner), counted: true });
  const today = (usage as { usedToday?: number } | undefined)?.usedToday;
  check(u.status === 200 && usage?.tasksUsed === counted && today === startedToday && startedToday > counted && usage.tasksLeft === Math.min(usage.tasksAllowed - counted, 20 - startedToday) && usage.estimateUsd > 0, 'usage: every started run uses a slot of the day, counted ones a task', { usage, startedToday, counted });
  const User = (await import('../../../models/User')).default;
  await useDeps(policy(flagshipJob({ draftOnly: true })).model);
  await User.updateOne({ _id: s.owner }, { $set: { plan: 'free', trialEndsAt: new Date(Date.now() - 86_400_000) } });
  const ro = await asPerson(port, s.owner, 'POST', '/api/agent/runs', { task: 'Draft a post' });
  check(ro.status === 402, 'a read-only account starts no run', ro.body);
  await User.updateOne({ _id: s.owner }, { $set: { plan: 'creator' } });
  await LlmUsage.create({ userId: new mongoose.Types.ObjectId(s.owner), feature: 'metadata', llmModel: 'm', inputTokens: 1, outputTokens: 1, costUsd: 2.95, counted: true });
  const pool = await asPerson(port, s.owner, 'POST', '/api/agent/runs', { task: 'Draft a post' });
  check(pool.status === 402 && pool.body.code === 'ai-limit', 'the AI pool left cannot hold the estimate: refused', pool.body);
  await LlmUsage.deleteMany({ feature: 'metadata' });
  const { PLANS } = await import('../../../config/plans');
  const fill = Array.from({ length: PLANS.creator.agentTasks }, () => ({ userId: new mongoose.Types.ObjectId(s.owner), workspaceId: s.ws, task: 'x', llmModel: 'm', status: 'done', counted: true, startedAt: new Date(Date.now() - 2 * 86_400_000 * 0), purgeAt: new Date(Date.now() + 86_400_000) }));
  await AgentRun.insertMany(fill);
  const out = await asPerson(port, s.owner, 'POST', '/api/agent/runs', { task: 'Draft a post' });
  check(out.status === 402 && (out.body.code === 'agent-limit' || out.body.code === 'agent-daily'), 'the month\'s or the day\'s tasks used: refused', out.body);
}

async function main(): Promise<void> {
  port = await reservePort();
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('agent-runs');
  const social = await import('../../../queues/socialPublishQueue');
  const app = await startApp(port);
  try {
    const s = await seed('r');
    const User = (await import('../../../models/User')).default;
    await User.updateOne({ _id: s.owner }, { $set: { plan: 'creator' } });
    const first = await flagship(s);
    await stopAndStream(s);
    await earlyEndAfterWork(s, 'stop');
    await earlyEndAfterWork(s, 'timeout');
    await refusedAtStart(s);
    await staleRun(s);
    await budget(s, first);
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    app.server.close();
    await social.socialPublishQueue.obliterate({ force: true }).catch(() => undefined);
    await social.socialPublishQueue.close().catch(() => undefined);
    await closeCheckDb();
    redis.kill();
  }
  finish();
}

void main();
