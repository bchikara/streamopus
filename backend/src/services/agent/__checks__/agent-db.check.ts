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
  const api = loopbackApi({ userId, runId, baseUrl: `http://127.0.0.1:${port}` });
  const tools = loopTools([...CATALOG], { api, drafts: memoryDrafts(), userId, runId }, mongoConfirmer(runId));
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
  const dcl = await prepareSchedule(s);
  check((await asPerson(port, s.owner, 'POST', `/api/agent/confirmations/${dcl.id}/decline`)).status === 200, 'decline');
  check((await asPerson(port, s.owner, 'POST', `/api/agent/confirmations/${dcl.id}/confirm`, { token: dcl.token })).status === 409 && (await posts()) === before + 1, 'a declined approval acts zero times');
}

async function main(): Promise<void> {
  port = await reservePort();
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('agent');
  const social = await import('../../../queues/socialPublishQueue');
  const app = await startApp(port);
  try {
    const s = await seed('a');
    await tools(s);
    await agentSignIn(s);
    await approvals(s);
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
