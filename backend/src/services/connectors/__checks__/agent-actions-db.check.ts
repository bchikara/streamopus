/**
 * The meeting agent against a real local Mongo, with stubbed fetch for
 * Linear and Slack (services/connectors/): connect through state + cookie
 * (tokens and the webhook stored sealed, never plain), a task run creates one
 * Linear issue with Cue's fixed id and stores the link, approving again or
 * twice at once never makes a second, a failure keeps the same id for the
 * retry, a run that crashed is taken over for Linear but not repeated for
 * Slack, skip and bring back, the follow-up email lands in the outbox, a
 * reader cannot get the host's recap, autopilot runs only the host's own
 * items, a lost Slack channel marks the connection "reconnect", the audit log
 * has each step, and disconnect, session purge and account deletion clean up
 * (revoking at the tool).
 *
 *   run:   npx tsx src/services/connectors/__checks__/agent-actions-db.check.ts
 *   needs: a local mongod on :27017 (database opus-e2e, or CHECK_MONGO_URI). Mail goes to a
 *          throwaway outbox folder. Uses throwaway users on example.test and
 *          removes everything it made.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-agent-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;

import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

const creds = { clientId: 'cid', clientSecret: 'cs' };
const cfg = { creds: { linear: creds, slack: creds }, publicApiUrl: 'https://api.test', frontendUrl: 'https://app.test' };
const HOOK = 'https://hooks.slack.com/services/T1/B1/secret';
const issue = (id: string, n: number) => ({ status: 200, json: { data: { issueCreate: { success: true, issue: { id, identifier: `ENG-${n}`, url: `https://linear.app/acme/issue/ENG-${n}`, title: 't' } } } } });

async function main(): Promise<void> {
  // CHECK_MONGO_URI points the check at a throwaway database; the default is the local e2e one.
  await mongoose.connect(process.env.CHECK_MONGO_URI || 'mongodb://localhost:27017/opus-e2e');
  const { stubHttp } = await import('../../social/__checks__/stub');
  const User = (await import('../../../models/User')).default;
  const Meeting = (await import('../../../models/Meeting')).default;
  const Session = (await import('../../../models/Session')).default;
  const { Connection } = await import('../../../models/Connection');
  const { AgentAction, AgentActionLog } = await import('../../../models/AgentAction');
  const conns = await import('../connections');
  const run = await import('../runAction');
  const { agentView } = await import('../agentState');
  const { runAutopilot } = await import('../autopilot');
  const { issueIdFor } = await import('../linearApi');
  const { purgeSessionData } = await import('../../sessionPurge');
  const { meetingReader } = await import('../../meetingReaders');
  const { readOutbox } = await import('../../emailOutbox');
  await Promise.all([AgentAction.createIndexes(), Connection.createIndexes()]);

  const tag = Date.now().toString(36);
  const [host, sam, stranger] = await User.create([
    { name: 'Riya Host', email: `riya-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Sam Lee', email: `sam-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Nobody', email: `nobody-${tag}@example.test`, provider: 'local', emailVerified: true },
  ]);
  const ids = [host, sam, stranger].map((u) => String(u._id));
  const session = await Session.create({ userId: host._id, name: 'Weekly sync', kind: 'meeting', date: new Date(), startTime: '10:00', endTime: '10:30', timezone: 'UTC' });
  const m = await Meeting.create({
    sessionId: session._id, userId: host._id, name: 'Weekly sync', status: 'ended', startedAt: new Date(), endedAt: new Date(),
    people: [{ userId: ids[0], name: 'Riya Host' }, { userId: ids[1], name: 'Sam Lee' }],
    notes: {
      summary: 'Budget agreed.', decisions: [{ id: 'd1', text: 'Ship Friday' }], source: 'edited', writtenAt: new Date(),
      actions: [
        { id: 'a1', text: 'Send the budget', owner: 'Sam Lee', ownerUserId: ids[1], due: '2026-12-04', done: false },
        { id: 'a2', text: 'Book the room', owner: 'Riya Host', ownerUserId: ids[0], done: false },
      ],
    },
  });
  try {
    // Connect Linear: state + browser cookie, code exchange, profile, stored sealed.
    const start = await conns.startConnect(ids[0], 'linear', 'https://api.test', `meeting:${String(m._id)}`, cfg);
    const state = new URL(start.url).searchParams.get('state') ?? '';
    const wrong = await conns.finishConnect('linear', { code: 'c', state }, 'not-the-cookie', stubHttp([]).http, cfg);
    check(!wrong.ok && wrong.message.includes('same browser'), 'connect refused from another browser', wrong);
    const start2 = await conns.startConnect(ids[0], 'linear', 'https://api.test', `meeting:${String(m._id)}`, cfg);
    const st2 = new URL(start2.url).searchParams.get('state') ?? '';
    const lin = stubHttp([
      { status: 200, json: { access_token: 'lin-access', refresh_token: 'lin-refresh', expires_in: 86400 } },
      { status: 200, json: { data: { viewer: { id: 'v1', name: 'Riya' }, organization: { name: 'Acme', urlKey: 'acme' }, teams: { nodes: [{ id: 't1', name: 'Engineering', key: 'ENG' }] } } } },
    ]);
    const done = await conns.finishConnect('linear', { code: 'c', state: st2 }, start2.bind, lin.http, cfg);
    check(done.ok && done.back === `/dashboard/library/meeting/${String(m._id)}`, 'linear connected, back to the meeting', done);
    const raw = await mongoose.connection.collection('connections').findOne({ userId: host._id, tool: 'linear' });
    check(Boolean(raw) && !JSON.stringify(raw).includes('lin-access') && !JSON.stringify(raw).includes('lin-refresh'), 'linear tokens stored sealed');
    check(raw?.target?.name === 'Engineering', 'first team is the target', raw?.target);
    const replay = await conns.finishConnect('linear', { code: 'c', state: st2 }, start2.bind, stubHttp([]).http, cfg);
    check(!replay.ok, 'a used state does not connect twice');

    // Slack: connected with a webhook for #team (stored sealed).
    const s1 = await conns.startConnect(ids[0], 'slack', 'https://api.test', undefined, cfg);
    const slackState = new URL(s1.url).searchParams.get('state') ?? '';
    const sl = stubHttp([{ status: 200, json: { ok: true, access_token: 'xoxb-1', scope: 'incoming-webhook', team: { id: 'T1', name: 'Acme' }, incoming_webhook: { url: HOOK, channel: '#team', channel_id: 'C1' } } }]);
    const sdone = await conns.finishConnect('slack', { code: 'c', state: slackState }, s1.bind, sl.http, cfg);
    check(sdone.ok && sdone.back === '/dashboard/settings?s=tools', 'slack connected, back to settings', sdone);
    const rawS = await mongoose.connection.collection('connections').findOne({ userId: host._id, tool: 'slack' });
    check(!JSON.stringify(rawS).includes('hooks.slack.com') && !JSON.stringify(rawS).includes('xoxb-1'), 'slack webhook and token sealed');

    await linearRuns();
    await slackRuns();
    await otherRuns();
    await cleanup();
  } finally {
    await Promise.all([
      User.deleteMany({ _id: { $in: ids } }), Meeting.deleteMany({ sessionId: session._id }), Session.deleteOne({ _id: session._id }),
      Connection.deleteMany({ userId: { $in: ids } }), AgentAction.deleteMany({ userId: { $in: ids } }), AgentActionLog.deleteMany({ userId: { $in: ids } }),
    ]);
    await mongoose.disconnect().catch(() => undefined);
    fs.rmSync(outbox, { recursive: true, force: true });
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  // Queues and the studio store keep Redis connections open; end here like the other db checks.
  process.exit(failed ? 1 : 0);

  async function linearRuns(): Promise<void> {
    const v = await agentView(m, ids[0], true, cfg);
    check(v.proposals.map((p) => p.key).join() === 'task:linear:a1,task:linear:a2,recap:slack,followup:cue', 'host proposals', v.proposals.map((p) => p.key));
    // A failure first (Linear down), then the retry uses the same issue id.
    const down = stubHttp([new Error('offline')]);
    const f = await run.approve(m, ids[0], true, 'task:linear:a1', { title: 'Send the Q4 budget' }, 'manual', { http: down.http, cfg });
    check(f.state === 'failed' && f.error?.includes('did not answer') === true, 'offline run fails in plain words', f);
    const row = await AgentAction.findOne({ meetingId: m._id, userId: host._id, key: 'task:linear:a1' });
    const fixedId = issueIdFor(String(row?._id));
    const ok = stubHttp([issue(fixedId, 7)]);
    const p = await run.approve(m, ids[0], true, 'task:linear:a1', { title: 'Send the Q4 budget' }, 'manual', { http: ok.http, cfg });
    const sent = JSON.parse(ok.sent[0]?.body ?? '{}') as { variables?: { input?: Record<string, unknown> } };
    check(p.state === 'done' && p.result?.label === 'ENG-7' && p.result.url.endsWith('/ENG-7'), 'retry creates the issue and links it', p);
    check(sent.variables?.input?.id === fixedId && sent.variables.input.title === 'Send the Q4 budget' && sent.variables.input.dueDate === '2026-12-04' && sent.variables.input.teamId === 't1', 'issue sent with Cue id, edited title, due, team', sent.variables?.input);
    check(String(sent.variables?.input?.description).includes(`https://app.test/dashboard/library/meeting/${String(m._id)}`), 'issue links back to the meeting');
    const again = stubHttp([]);
    const p2 = await run.approve(m, ids[0], true, 'task:linear:a1', {}, 'manual', { http: again.http, cfg });
    check(p2.state === 'done' && again.sent.length === 0, 'approve again: no second call', again.sent.length);
    // Two approves at once for a2: one issue.
    const twice = stubHttp([issue('x', 8), issue('y', 9)]);
    const both = await Promise.allSettled([0, 1].map(() => run.approve(m, ids[0], true, 'task:linear:a2', {}, 'manual', { http: twice.http, cfg })));
    check(twice.sent.length === 1, 'two approves at once make one issue', twice.sent.length);
    check(both.some((r) => r.status === 'fulfilled' && r.value.state === 'done'), 'one of them is done', both.map((r) => r.status));
    // A crashed run (stale 'running') is taken over with the same id.
    await AgentAction.updateOne({ key: 'task:linear:a2', meetingId: m._id }, { $set: { status: 'running', startedAt: new Date(Date.now() - 10 * 60_000) }, $unset: { result: 1 } });
    const r2 = await AgentAction.findOne({ key: 'task:linear:a2', meetingId: m._id });
    const takeover = stubHttp([{ status: 200, json: { errors: [{ message: 'already exists' }] } }, { status: 200, json: { data: { issue: { id: issueIdFor(String(r2?._id)), identifier: 'ENG-8', url: 'https://linear.app/acme/issue/ENG-8', title: 't' } } } }]);
    const r3 = await run.approve(m, ids[0], true, 'task:linear:a2', {}, 'manual', { http: takeover.http, cfg });
    check(r3.state === 'done' && r3.result?.label === 'ENG-8', 'stale Linear run taken over, finds the issue it made', r3);
  }

  async function slackRuns(): Promise<void> {
    const reader = await run.approve(m, ids[1], false, 'recap:slack', {}, 'manual', { http: stubHttp([]).http, cfg }).catch((e: unknown) => e);
    check(reader instanceof run.AgentRefusal && reader.status === 403, 'a reader cannot post the host recap', reader);
    const post = stubHttp([{ status: 200 }]);
    const r = await run.approve(m, ids[0], true, 'recap:slack', {}, 'manual', { http: post.http, cfg });
    check(r.state === 'done' && post.sent[0]?.url === HOOK && r.result?.url === 'https://slack.com/app_redirect?channel=C1&team=T1', 'recap posted to the webhook, links the channel', r);
    check(post.sent[0]?.body.includes('Open the meeting in Cue') === true, 'recap links back to the meeting');
    // A crashed Slack post is never repeated blind.
    await AgentAction.updateOne({ key: 'recap:slack', meetingId: m._id }, { $set: { status: 'running', startedAt: new Date(Date.now() - 10 * 60_000) } });
    const blind = stubHttp([{ status: 200 }]);
    const res = await run.approve(m, ids[0], true, 'recap:slack', {}, 'manual', { http: blind.http, cfg }).catch((e: unknown) => e);
    check(res instanceof run.AgentRefusal && res.code === 'check-first' && blind.sent.length === 0, 'stale Slack post: ask to check first, no repost', res);
    // The channel was removed: reconnect.
    const gone = stubHttp([{ status: 404, json: 'channel_not_found' }]);
    const g = await run.approve(m, ids[0], true, 'recap:slack', {}, 'manual', { http: gone.http, cfg });
    const c = await Connection.findOne({ userId: host._id, tool: 'slack' });
    check(g.state === 'failed' && c?.status === 'reconnect', 'lost channel marks Slack reconnect', { g, status: c?.status });
  }

  async function otherRuns(): Promise<void> {
    // Sam, a reader, connects nothing: a connect line, no tasks; a stranger cannot read the meeting at all.
    const sv = await agentView(m, ids[1], false, cfg);
    check(sv.proposals.length === 0 && sv.needs.map((n) => n.state).join() === 'connect', 'reader without tools sees a connect line', sv);
    check((await meetingReader(m, ids[2])) === null, 'a stranger is not a reader (routes answer 404)');
    // Skip and bring back.
    const m2 = await Meeting.create({ sessionId: session._id, userId: host._id, name: 'Second', status: 'ended', startedAt: new Date(), people: [{ userId: ids[0], name: 'Riya Host' }, { userId: ids[1], name: 'Sam Lee' }],
      notes: { summary: '', decisions: [], source: 'edited', writtenAt: new Date(), actions: [{ id: 'b1', text: 'Mine', ownerUserId: ids[0], owner: 'Riya Host', done: false }, { id: 'b2', text: 'Sams', ownerUserId: ids[1], owner: 'Sam Lee', done: false }] } });
    await run.setSkipped(m2, ids[0], true, 'task:linear:b2', true, cfg);
    let v = await agentView(m2, ids[0], true, cfg);
    check(v.proposals.find((p) => p.key === 'task:linear:b2')?.state === 'skipped', 'skipped');
    await run.setSkipped(m2, ids[0], true, 'task:linear:b2', false, cfg);
    v = await agentView(m2, ids[0], true, cfg);
    check(v.proposals.find((p) => p.key === 'task:linear:b2')?.state === 'ready', 'brought back');
    // Autopilot: only Linear on; makes the host's own item, leaves Sam's.
    await Connection.updateOne({ userId: host._id, tool: 'linear' }, { $set: { autopilot: true } });
    const auto = stubHttp([issue('z', 11)]);
    const ran = await runAutopilot(String(m2._id), { http: auto.http, cfg });
    v = await agentView(m2, ids[0], true, cfg);
    check(ran === 1 && v.proposals.find((p) => p.key === 'task:linear:b1')?.how === 'autopilot' && v.proposals.find((p) => p.key === 'task:linear:b2')?.state === 'ready', 'autopilot ran only the host item', { ran, v: v.proposals });
    check(!v.proposals.some((p) => p.key === 'followup:cue' && p.state === 'done'), 'autopilot never sends the email');
    // Follow-up email through the agent: in the outbox, once.
    const fu = await run.approve(m, ids[0], true, 'followup:cue', {}, 'manual', { http: stubHttp([]).http, cfg });
    const mails = readOutbox(outbox, `sam-${tag}@example.test`);
    check(fu.state === 'done' && fu.result?.label === 'Emailed 1 person' && mails.length === 1, 'follow-up email sent to Sam', { fu, mails: mails.length });
    const logs = await AgentActionLog.find({ userId: host._id }).lean<Array<{ event: string }>>();
    const events = new Set(logs.map((l) => l.event));
    check(['connected', 'approved', 'done', 'failed', 'skipped', 'undo-skip', 'autopilot', 'lost-access'].every((e) => events.has(e)), 'audit log has each step', [...events]);
  }

  async function cleanup(): Promise<void> {
    const rev = stubHttp([{ status: 200, json: { ok: true } }]);
    check(await conns.disconnect(ids[0], 'slack', rev.http), 'slack disconnected');
    check(rev.sent[0]?.url.includes('auth.revoke') === true && (await Connection.countDocuments({ userId: host._id, tool: 'slack' })) === 0, 'slack revoked and forgotten');
    const all = stubHttp([{ status: 200, json: {} }]);
    check((await conns.revokeAllConnectionsOf(ids[0], all.http)) === 1 && all.sent[0]?.url.includes('linear.app/oauth/revoke') === true, 'account deletion revokes Linear');
    check((await AgentAction.countDocuments({ meetingId: m._id })) > 0, 'actions exist before the purge');
    await purgeSessionData([String(session._id)]);
    check((await AgentAction.countDocuments({ meetingId: m._id })) === 0 && (await AgentActionLog.countDocuments({ meetingId: m._id })) === 0, 'session purge removes the agent rows and their log lines');
  }
}

main().catch(async (error: unknown) => {
  process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
