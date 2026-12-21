/**
 * Workspace Slack alerts against a real local Mongo and a fake Slack
 * (services/collabSlack.ts): only owners and admins set them; only
 * https://hooks.slack.com/services/ addresses are taken; an admin's own Slack
 * connection is reused; a comment posts who and where with a link, never its
 * words; events can be switched off one by one; Slack refusing turns the
 * alerts off with the reason; removing stops them.
 *
 *   run:   npx tsx src/services/__checks__/collab-slack-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database). No request leaves the machine.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
async function refusal(p: Promise<unknown>): Promise<number | null> {
  try { await p; return null; } catch (e) { return (e as { status?: number }).status ?? 500; }
}

async function main(): Promise<void> {
  await openCheckDb('collab-slack');
  const posts: Array<{ url: string; body: string }> = [];
  let answer = 200;
  const slack = await import('../collabSlack');
  slack.setSlackHttpForChecks(async (url, init) => { posts.push({ url, body: String(init?.body ?? '') }); return new Response(answer === 200 ? 'ok' : 'channel_not_found', { status: answer }); });
  const User = (await import('../../models/User')).default;
  const { Workspace } = await import('../../models/Workspace');
  const { Project } = await import('../../models/Project');
  const { Connection } = await import('../../models/Connection');
  const { SlackAlert } = await import('../../models/SlackAlert');
  const { seal } = await import('../../utils/secretBox');
  const mk = (name: string, email: string) => User.create({ name, email, provider: 'local', emailVerified: true });
  const [own, ed] = await Promise.all([mk('Own Sl', 'own.sl@example.test'), mk('Ed Sl', 'ed.sl@example.test')]);
  const now = new Date();
  const ws = await Workspace.create({ name: 'Slack team', ownerId: own._id, members: [{ userId: own._id, role: 'owner', joinedAt: now }, { userId: ed._id, role: 'editor', joinedAt: now }] });
  const show = await Project.create({ userId: own._id, workspaceId: ws._id, name: 'Slack show' });
  const O = String(own._id);
  try {
    check((await refusal(slack.setSlackAlerts(String(ed._id), ws._id, { webhookUrl: 'https://hooks.slack.com/services/T000/B000/xxxxxxxxxxxx' }))) === 403, 'an editor cannot set Slack alerts');
    check((await refusal(slack.setSlackAlerts(O, ws._id, { webhookUrl: 'https://evil.example.com/hook' }))) === 400, 'only Slack webhook addresses are taken');
    check((await refusal(slack.setSlackAlerts(O, ws._id, { useMyConnection: true }))) === 409, 'reusing a Slack connection needs one');
    await Connection.create({ userId: own._id, tool: 'slack', externalId: 'T1', accountName: 'Acme', accessSealed: seal('x', 'platform-tokens'), webhookSealed: seal('https://hooks.slack.com/services/T1/B1/conn', 'platform-tokens'), target: { id: 'C1', name: '#reviews' } });
    const on = await slack.setSlackAlerts(O, ws._id, { useMyConnection: true });
    check(on?.channel === '#reviews' && on.source === 'connection', 'the admin\'s own Slack connection is reused', on);
    const got = await slack.getSlackAlerts(O, ws._id);
    check(got.alerts?.on === true && got.myConnection !== null, 'Settings reads it back');

    await slack.slackForComment({ projectId: show._id, title: 'Intro cut', ownerLink: '/dashboard/edit/x' }, { author: { name: 'Rita' }, mentions: [new mongoose.Types.ObjectId()] });
    check(posts.length === 2 && posts.every((p) => p.url === 'https://hooks.slack.com/services/T1/B1/conn'), 'a mention posts twice (mention and comment) to the reused hook', posts.length);
    check(posts.every((p) => /Rita/.test(p.body) && /Intro cut/.test(p.body) && /Open in Cue/.test(p.body)), 'who, where and a link');
    const commentWords = 'SECRET-TRANSCRIPT-WORDS';
    await slack.slackForComment({ projectId: show._id, title: 'Intro cut', ownerLink: '/x' }, { author: { name: 'Rita' }, ...({ body: commentWords } as object) } as { author: { name: string } });
    check(!posts.some((p) => p.body.includes(commentWords)), 'never the words of a comment');

    await slack.setSlackAlerts(O, ws._id, { events: ['approval_request'] });
    const before = posts.length;
    await slack.slackForComment({ projectId: show._id, title: 'Intro cut', ownerLink: '/x' }, { author: { name: 'Rita' } });
    check(posts.length === before, 'a switched-off event posts nothing');
    check(await slack.slackAlert(ws._id, 'approval_request', 'Ana asked for approval on Intro', '/x'), 'an approval request posts');

    answer = 404;
    check(!(await slack.slackAlert(ws._id, 'approval_request', 'Again', '/x')), 'Slack refusing is not thrown');
    const row = await SlackAlert.findOne({ workspaceId: ws._id }).lean<{ offAt?: Date; lastError?: string }>();
    check(Boolean(row?.offAt) && Boolean(row?.lastError), 'a channel Slack no longer takes turns alerts off with the reason', row);
    answer = 200;
    const n = posts.length;
    await slack.slackAlert(ws._id, 'approval_request', 'While off', '/x');
    check(posts.length === n, 'nothing posts while off');
    check(await slack.testSlackAlert(O, ws._id), 'Send a test turns it back on and posts');
    await slack.removeSlackAlerts(O, ws._id);
    check(!(await slack.slackAlert(ws._id, 'approval_request', 'Gone', '/x')), 'removed: nothing posts');
  } finally {
    await Promise.all([SlackAlert.deleteMany({}), Connection.deleteMany({}), Project.deleteMany({}), Workspace.deleteMany({}), User.deleteMany({ email: /\.sl@example\.test$/ })]);
    await closeCheckDb();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`FAIL crashed ${(e as Error).stack}\n`); process.exit(1); });
