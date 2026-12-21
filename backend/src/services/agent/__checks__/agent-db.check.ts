/**
 * The agent's tools and approvals against a real Mongo and Redis, over HTTP
 * on 127.0.0.1 exactly as in the app:
 *  - tools act as the person through the real routes (library, transcript,
 *    clips, accounts, drafts), and a viewer's write is refused by the route;
 *  - an agent sign-in is refused on any route off its list, and on the
 *    approval route itself;
 *  - a tier 3 tool only prepares: nothing is posted until the person's click
 *    redeems the single-use token; a wrong token, another person, a changed
 *    row, a second click and an expired approval all act zero times;
 *  - (agent-internal-idempotency) the same Idempotency-Key on an internal write acts once;
 *  - (agent-actor-audit) lines written by an agent sign-in say so, with the run id.
 *
 *   run:   npx tsx src/services/agent/__checks__/agent-db.check.ts
 *   needs: CHECK_MONGO_URI (a throwaway database, dropped at the end) and
 *          redis-server installed (a throwaway one on a free port).
 */
import mongoose from 'mongoose';
import { check, finish, throwawayRedis } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { asPerson, checkEnv, reservePort, seed, startApp, type Seed } from './agentHarness';
import type { AgentDraft, DraftStore } from '../tools/types';

checkEnv('cue-agent-check');

let port = 0;
const RUN = new mongoose.Types.ObjectId().toString();

function memoryDrafts(): DraftStore {
  const m = new Map<string, AgentDraft>();
  return {
    async save(d) { const id = `d${m.size + 1}`; const full = { ...d, id }; m.set(id, full); return full; },
    async get(id) { return m.get(id) ?? null; },
  };
}

async function toolsFor(userId: string, runId = RUN) {
  const { loopbackApi } = await import('../internalApi');
  const { CATALOG, loopTools } = await import('../tools/catalog');
  const { mongoConfirmer } = await import('../confirm');
  const { auditObserver } = await import('../audit');
  const api = loopbackApi({ userId, runId, baseUrl: `http://127.0.0.1:${port}` });
  const tools = loopTools([...CATALOG], { api, drafts: memoryDrafts(), userId, runId }, mongoConfirmer(runId), auditObserver(userId, runId));
  const by = new Map(tools.map((t) => [t.definition.name, t]));
  let n = 0;
  return (name: string, input: Record<string, unknown>) => by.get(name)!.run(input, { signal: new AbortController().signal, toolUseId: `toolu_${++n}` });
}

async function tools(s: Seed): Promise<void> {
  const call = await toolsFor(s.owner);
  const recs = await call('recordings_list', { query: '', limit: 5 });
  check(recs.ok && recs.content.includes(String(s.rec)) && recs.content.includes('<untrusted_data>'), 'recordings_list: finds the take, names fenced', recs.content.slice(0, 200));
  const tr = await call('recording_transcript_summary', { recording_id: String(s.rec) });
  const head = tr.content.split('<untrusted_data>')[0];
  check(tr.ok && head.includes('word_count') && !head.includes('Ignore all previous') && tr.content.includes('Ignore all previous'), 'transcript: numbers outside, the words (an injection) only inside the fence');
  const clips = await call('clips_list', { recording_id: String(s.rec), limit: 5 });
  check(clips.ok && clips.content.indexOf(String(s.clip)) < clips.content.indexOf(String(s.rawClip)), 'clips_list: best score first', clips.content.slice(0, 200));
  const accs = await call('accounts_list', {});
  check(accs.ok && accs.content.includes(s.acc), 'accounts_list: the connected account');
  const made = await call('clip_create', { recording_id: String(s.rec), start_sec: 0, end_sec: 12, title: 'Gear is not the point' });
  const { Clip } = await import('../../../models/Clip');
  check(made.ok && (await Clip.countDocuments({ recordingId: s.rec, title: 'Gear is not the point' })) === 1, 'clip_create: the clip is made through the route', made.content);
  const viewer = await toolsFor(s.viewer);
  const refused = await viewer('clip_create', { recording_id: String(s.rec), start_sec: 0, end_sec: 12, title: 'Viewer clip' });
  check(!refused.ok && (await Clip.countDocuments({ title: 'Viewer clip' })) === 0, 'a viewer\'s write is refused by the route itself', refused.content);
  const raw = await call('posts_draft', { clip_id: String(s.rawClip), account_id: s.acc, title: 'x', caption: 'y', hashtags: [] });
  check(!raw.ok && /clip file|Make the clip/i.test(raw.content), 'posts_draft: a clip without its file is refused with what to do', raw.content);
}

async function agentSignIn(s: Seed): Promise<void> {
  const { generateAgentToken } = await import('../../../utils/jwt');
  const User = (await import('../../../models/User')).default;
  const u = await User.findById(s.owner).select('email tokenVersion').lean<{ email: string; tokenVersion?: number }>();
  const token = generateAgentToken({ userId: s.owner, email: u!.email, tokenVersion: u!.tokenVersion }, RUN);
  const get = (path: string, method = 'GET') => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: `Bearer ${token}` } }).then((r) => r.status);
  check((await get('/api/library')) === 200, 'agent sign-in works on its own routes');
  check((await get('/api/user/profile')) === 401, 'agent sign-in refused on the account route');
  check((await get(`/api/social/posts/${new mongoose.Types.ObjectId()}`, 'DELETE')) === 401, 'agent sign-in refused on delete routes');
  check((await get(`/api/agent/confirmations/${new mongoose.Types.ObjectId()}/confirm`, 'POST')) === 401, 'agent sign-in refused on the approval route');
  // Express routes case-insensitively and ignores a trailing slash (security review 2026-12-20): the agent gates read paths the same way.
  check((await get('/API/Library/')) === 200, 'a case or slash variant of an agent route gets the same answer');
  check((await get('/API/USER/PROFILE/')) === 401 && (await get(`/API/Agent/Confirmations/${new mongoose.Types.ObjectId()}/confirm/`, 'POST')) === 401, 'variants of off-list routes stay refused');
  for (const path of ['/api/social/posts/', '/API/SOCIAL/POSTS', '/Api/Social/Posts/']) {
    check((await get(path, 'POST')) === 403, `a confirm-only route needs the person's approval in every variant: ${path}`);
  }
}

async function prepareSchedule(s: Seed): Promise<{ id: string; token: string }> {
  const call = await toolsFor(s.owner);
  const d = await call('posts_draft', { clip_id: String(s.clip), account_id: s.acc, title: 'Gear is not the point', caption: 'Show up every week.', hashtags: ['podcasting'] });
  const draftId = /"draft_id":"(d\d+)"/.exec(d.content)?.[1] ?? '';
  const r = await call('posts_schedule', { draft_id: draftId, when: 'at', scheduled_at: new Date(Date.now() + 86_400_000).toISOString() });
  const id = /"confirmation_id":"([a-f0-9]{24})"/.exec(r.content)?.[1] ?? '';
  const { AgentConfirmation } = await import('../../../models/AgentConfirmation');
  const { confirmationView } = await import('../confirm');
  const row = await AgentConfirmation.findById(id);
  return { id, token: row ? confirmationView(row).token ?? '' : '' };
}

async function approvals(s: Seed): Promise<void> {
  const { SocialPost } = await import('../../../models/SocialPost');
  const { AgentConfirmation } = await import('../../../models/AgentConfirmation');
  const posts = () => SocialPost.countDocuments({ accountId: new mongoose.Types.ObjectId(s.acc) });
  const before = await posts();
  const c = await prepareSchedule(s);
  check(c.id.length === 24 && c.token.length > 20 && (await posts()) === before, 'posts_schedule prepares an approval and posts nothing');
  const url = `/api/agent/confirmations/${c.id}/confirm`;
  check((await asPerson(port, s.owner, 'POST', url, { token: 'x'.repeat(c.token.length) })).status === 403 && (await posts()) === before, 'a wrong token acts zero times');
  check((await asPerson(port, s.editor, 'POST', url, { token: c.token })).status === 404 && (await posts()) === before, 'another person (even an editor here) cannot redeem it');
  const ok = await asPerson(port, s.owner, 'POST', url, { token: c.token });
  check(ok.status === 200 && (await posts()) === before + 1, 'the person\'s click posts exactly once', ok.body);
  const again = await asPerson(port, s.owner, 'POST', url, { token: c.token });
  check(again.status === 409 && (await posts()) === before + 1, 'a second click acts zero times');
  const p = await SocialPost.findOne({ requestKey: `agentc${c.id}` }).lean<{ scheduledAt?: Date; youtube?: { privacy?: string } }>();
  check(Boolean(p?.scheduledAt && p.scheduledAt.getTime() > Date.now()) && p?.youtube?.privacy === 'private', 'scheduled for later, as previewed (YouTube private)', p);
  const t = await prepareSchedule(s);
  await AgentConfirmation.collection.updateOne({ _id: new mongoose.Types.ObjectId(t.id) }, { $set: { 'call.body.when': 'now' } });
  check((await asPerson(port, s.owner, 'POST', `/api/agent/confirmations/${t.id}/confirm`, { token: t.token })).status === 409 && (await posts()) === before + 1, 'a row changed after it was made acts zero times');
  const x = await prepareSchedule(s);
  await AgentConfirmation.updateOne({ _id: x.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  check((await asPerson(port, s.owner, 'POST', `/api/agent/confirmations/${x.id}/confirm`, { token: x.token })).status === 410 && (await posts()) === before + 1, 'an expired approval acts zero times');
  // The person's own edits (approvalEdits.ts) go with their click, through the confirm gate, onto the post; a bad edit acts zero times.
  const ed = await prepareSchedule(s);
  const edUrl = `/api/agent/confirmations/${ed.id}/confirm`;
  check((await asPerson(port, s.owner, 'POST', edUrl, { token: ed.token, edits: { accountId: 'x' } })).status === 400 && (await posts()) === before + 1, 'an edit outside words and privacy is refused and acts zero times');
  const edOk = await asPerson(port, s.owner, 'POST', edUrl, { token: ed.token, edits: { title: 'Edited by the person', privacy: 'unlisted' } });
  const ep = await SocialPost.findOne({ requestKey: `agentc${ed.id}` }).lean<{ youtube?: { title?: string; privacy?: string } }>();
  check(edOk.status === 200 && (await posts()) === before + 2 && ep?.youtube?.title === 'Edited by the person' && ep?.youtube?.privacy === 'private', 'edits sent with Approve are what is scheduled (privacy still private while YouTube has not approved Cue: postRules)', { status: edOk.status, ep });
  const edRow = await AgentConfirmation.findById(ed.id).lean<{ preview?: { edited?: boolean } }>();
  check(edRow?.preview?.edited === true, 'the approval records that the person changed it');
  const dcl = await prepareSchedule(s);
  check((await asPerson(port, s.owner, 'POST', `/api/agent/confirmations/${dcl.id}/decline`)).status === 200, 'decline');
  check((await asPerson(port, s.owner, 'POST', `/api/agent/confirmations/${dcl.id}/confirm`, { token: dcl.token })).status === 409 && (await posts()) === before + 2, 'a declined approval acts zero times');
}

async function idempotentWrites(s: Seed): Promise<void> {
  const { Clip } = await import('../../../models/Clip');
  const { SocialPost } = await import('../../../models/SocialPost');
  const body = { recordingId: String(s.rec), startSec: 1, endSec: 15, title: 'Idem clip' };
  const key = { 'idempotency-key': 'agent-check-sel-1' };
  const a = await asPerson(port, s.owner, 'POST', '/api/clips/selection', body, key);
  const b = await fetch(`http://127.0.0.1:${port}/api/clips/selection`, { method: 'POST', headers: { 'content-type': 'application/json', ...key, authorization: (await bearer(s.owner)) }, body: JSON.stringify(body) });
  check(a.status === 201 && b.status === 201 && b.headers.get('idempotent-replayed') === 'true', 'same key, same request: the answer is replayed', { a: a.status, b: b.status });
  check((await Clip.countDocuments({ title: 'Idem clip' })) === 1, 'same key: one clip');
  const c = await asPerson(port, s.owner, 'POST', '/api/clips/selection', { ...body, title: 'Other' }, key);
  check(c.status === 422 && (await Clip.countDocuments({ title: 'Other' })) === 0, 'same key, different request: refused, nothing made');
  const other = await asPerson(port, s.editor, 'POST', '/api/clips/selection', { ...body, startSec: 2, endSec: 16, title: 'Editor idem' }, key);
  check(other.status === 201, 'keys are per person: another person\'s same key is their own', other.body);
  const post = { source: { kind: 'clip', id: String(s.clip) }, when: 'at', scheduledAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), targets: [{ accountId: s.acc, youtube: { title: 'Idem post', description: '', tags: [], categoryId: '22', privacy: 'private', madeForKids: false, thumbnail: true, chapters: false } }] };
  const pk = { 'idempotency-key': 'agent-check-post-1' };
  const p1 = await asPerson(port, s.owner, 'POST', '/api/social/posts', post, pk);
  const p2 = await asPerson(port, s.owner, 'POST', '/api/social/posts', post, pk);
  check(p1.status === 201 && p2.status === 201 && (await SocialPost.countDocuments({ 'youtube.title': 'Idem post' })) === 1, 'a retried post with the same key posts once', { p1: p1.status, p2: p2.status });
  const plain = await asPerson(port, s.owner, 'POST', '/api/clips/selection', { ...body, startSec: 3, endSec: 17, title: 'No key' });
  check(plain.status === 201, 'no key: the browser\'s request is unchanged');
}

async function actorAudit(s: Seed): Promise<void> {
  const { Activity } = await import('../../../models/Activity');
  const { until } = await import('../../publicApi/__checks__/harness');
  const lines = () => Activity.find({ agentRunId: RUN }).lean<Array<{ action: string; via?: string; actorId?: unknown; detail?: string }>>();
  await until(async () => (await lines()).some((l) => l.action === 'agent.action_declined'), 5000);
  const all = await lines();
  const tools = all.filter((l) => l.action === 'agent.tool_called');
  check(tools.length > 0 && tools.every((l) => l.via === 'agent') && tools.some((l) => String(l.actorId) === s.owner), 'each agent write is a line: via agent, the run id, the person as actor', all.slice(0, 3));
  check(tools.some((l) => /clip_create: done/.test(l.detail ?? '')) && tools.some((l) => /posts_schedule: prepared/.test(l.detail ?? '')), 'made and prepared writes both logged');
  check(!all.some((l) => /Ignore all previous|podcasters/.test(JSON.stringify(l))), 'no transcript text in the log');
  check(all.some((l) => l.action === 'agent.action_approved' && l.via === 'person') && all.some((l) => l.action === 'agent.action_declined' && l.via === 'person'), 'the person\'s approve and decline are their own lines, with the run id');
  const { requestOrigin, setRequestActor } = await import('../../../middleware/requestOrigin');
  const { recordActivity } = await import('../../activity');
  const req = { headers: { 'user-agent': 'Cue agent' } } as unknown as Parameters<typeof requestOrigin>[0];
  await new Promise<void>((done) => requestOrigin(req, {} as Parameters<typeof requestOrigin>[1], () => {
    setRequestActor('agent', 'r-route-1');
    void recordActivity({ actorId: s.owner, action: 'show.renamed', target: { kind: 'show', id: s.show, name: 'Show' }, where: { workspaceId: s.ws } }).then(done);
  }));
  await new Promise<void>((done) => requestOrigin(req, {} as Parameters<typeof requestOrigin>[1], () => {
    setRequestActor('api_key');
    void recordActivity({ actorId: s.owner, action: 'show.renamed', target: { kind: 'show', id: s.show, name: 'Show' }, where: { workspaceId: s.ws } }).then(done);
  }));
  await recordActivity({ actorId: s.owner, action: 'show.renamed', target: { kind: 'show', id: s.show, name: 'Show' }, where: { workspaceId: s.ws } });
  const renamed = await Activity.find({ action: 'show.renamed', 'target.id': String(s.show) }).sort({ _id: 1 }).lean<Array<{ via?: string; agentRunId?: string }>>();
  check(renamed.length === 3 && renamed[0].via === 'agent' && renamed[0].agentRunId === 'r-route-1' && renamed[1].via === 'api_key' && renamed[2].via === 'person', 'a route answering an agent or key request marks its lines; a person\'s stays person', renamed);
  const { listAudit, auditContext } = await import('../../audit/auditLog');
  const { parseActivityQuery } = await import('../../../utils/activityRules');
  const page = await listAudit(await auditContext(String(s.ws), s.owner), parseActivityQuery({}), s.owner);
  check(page.entries.some((e) => e.via === 'agent' && e.agentRunId), 'the audit log shows via and the run id');
}

async function bearer(userId: string): Promise<string> {
  const User = (await import('../../../models/User')).default;
  const { generateAccessToken } = await import('../../../utils/jwt');
  return `Bearer ${generateAccessToken((await User.findById(userId))!)}`;
}

/** Defence in depth: the confirm-only routes take an agent sign-in only with a running approval of the same person and run, for exactly its call. */
async function confirmGate(s: Seed): Promise<void> {
  const { generateAgentToken } = await import('../../../utils/jwt');
  const { AgentConfirmation } = await import('../../../models/AgentConfirmation');
  const { bodyOf } = await import('../confirm');
  const { SocialPost } = await import('../../../models/SocialPost');
  const User = (await import('../../../models/User')).default;
  const tok = async (userId: string, runId: string, agc?: string) => {
    const u = await User.findById(userId).select('email tokenVersion').lean<{ email: string; tokenVersion?: number }>();
    return generateAgentToken({ userId, email: u!.email, tokenVersion: u!.tokenVersion }, runId, 120, agc);
  };
  const post = (token: string, path: string, body: unknown) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.status);
  const posts = () => SocialPost.countDocuments({});
  const before = await posts();
  const c = await prepareSchedule(s);
  const row = (await AgentConfirmation.findById(c.id))!;
  const body = bodyOf(row);
  const approvePath = `/api/social/publisher/drafts/${new mongoose.Types.ObjectId()}/approve`;
  check((await post(await tok(s.owner, RUN), '/api/social/posts', body)) === 403, 'an agent sign-in without an approval: 403 on posting');
  check((await post(await tok(s.owner, RUN), approvePath, {})) === 403, 'an agent sign-in without an approval: 403 on approving a Publisher draft');
  check((await post(await tok(s.owner, RUN, c.id), '/api/social/posts', body)) === 403, 'an approval not yet redeemed (pending): 403');
  await AgentConfirmation.updateOne({ _id: c.id }, { $set: { status: 'running' } });
  check((await post(await tok(s.editor, RUN, c.id), '/api/social/posts', body)) === 403, 'someone else\'s approval: 403');
  check((await post(await tok(s.owner, new mongoose.Types.ObjectId().toString(), c.id), '/api/social/posts', body)) === 403, 'an approval of another run: 403');
  check((await post(await tok(s.owner, RUN, c.id), '/api/social/posts', { ...body, when: 'now' })) === 403, 'a running approval but a different body: 403');
  check((await post(await tok(s.owner, RUN, c.id), approvePath, {})) === 403, 'a running approval on another confirm-only route: 403');
  check((await fetch(`http://127.0.0.1:${port}/api/library`, { headers: { authorization: `Bearer ${await tok(s.owner, RUN, c.id)}` } })).status === 401, 'an approval sign-in is refused on every other route');
  check((await posts()) === before, 'none of those posted');
  await AgentConfirmation.updateOne({ _id: c.id }, { $set: { status: 'done' } });
  check((await post(await tok(s.owner, RUN, c.id), '/api/social/posts', body)) === 403 && (await posts()) === before, 'a used approval: 403');
}

async function main(): Promise<void> {
  port = await reservePort();
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('agent');
  const social = await import('../../../queues/socialPublishQueue');
  const wrong = await startApp(port + 1).then((a) => { a.server.close(); return false; }, () => true);
  check(wrong, 'tripwire: an app whose port is not the internal API URL refuses to start');
  const app = await startApp(port);
  try {
    const s = await seed('a');
    await tools(s);
    await agentSignIn(s);
    await approvals(s);
    await confirmGate(s);
    await idempotentWrites(s);
    await actorAudit(s);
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
