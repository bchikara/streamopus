/**
 * Workspace meeting policy against a real local Mongo (tracker
 * mtg-admin-privacy). Every rule is proved at the server: the route handlers
 * are called directly with a request as Express builds it, so nothing here
 * relies on a hidden button.
 *
 * - who reads and who changes the policy; every change audited
 * - transcription off / admins' meetings only / outside guests skipped
 *   (refused before any audio is read)
 * - the assistant ceiling (off, host only) on settings, asks and the GET
 * - AI writing off: notes and drafts refused, answers by rules, the model
 *   never called (memory facts, live answers), moments of AI-off meetings
 *   kept out of prompts
 * - memory off: nothing kept, opting in refused
 * - "don't remember what I say": the person's facts stay out of memory
 * - tools and autopilot blocked for this workspace's meetings
 * - share by link off: link not offered, not made, does not open
 * - join-link guests get no meeting page
 * - retention: a shorter retention purges at once (transcript, questions,
 *   memory, agent actions), including meetings from before policies; other
 *   workspaces untouched
 *
 *   run:   npx tsx src/services/__checks__/meeting-policy-db.check.ts
 *   needs: a local mongod on :27017 (a database of its own, utils/__checks__/checkDb) and Redis (the
 *          reminder queue is loaded). Throwaway users on example.test,
 *          removed at the end.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import type { Request, Response } from 'express';
import type { LlmClient } from '../llm';
import type { JsonCall, JsonResult } from '../llm/types';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

type Handler = (req: Request, res: Response) => Promise<void> | void;
interface Reply { status: number; body: Record<string, unknown> }

/** Calls a route handler the way Express would, after `protect` set req.user. */
async function call(h: Handler, user: string, opts: { params?: Record<string, string>; body?: unknown; query?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<Reply> {
  const out: Reply = { status: 200, body: {} };
  const res = {
    status(n: number) { out.status = n; return res; },
    json(b: Record<string, unknown>) { out.body = b; return res; },
  };
  const req = { user: { userId: user }, params: opts.params ?? {}, body: opts.body, query: opts.query ?? {}, headers: opts.headers ?? {}, method: 'POST' };
  await h(req as unknown as Request, res as unknown as Response);
  return out;
}

let llmCalls = 0;
const spyLlm: LlmClient = {
  available: true,
  async generateJson<T>(_c: JsonCall<T>): Promise<JsonResult<T>> {
    llmCalls++;
    return { value: { facts: [{ text: 'Sam leads pricing', about: ['Sam Lee'], line: 1 }] } as T, model: 'fake', inputTokens: 1, outputTokens: 1 };
  },
};

const AUDIO = Buffer.alloc(400, 1);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  await openCheckDb('meeting-policy');
  const User = (await import('../../models/User')).default;
  const Session = (await import('../../models/Session')).default;
  const Meeting = (await import('../../models/Meeting')).default;
  const MeetingAsk = (await import('../../models/MeetingAsk')).default;
  const MeetingMemory = (await import('../../models/MeetingMemory')).default;
  const { AgentAction } = await import('../../models/AgentAction');
  const { MeetingPolicyAudit } = await import('../../models/MeetingPolicyAudit');
  const { Workspace } = await import('../../models/Workspace');
  const { Project } = await import('../../models/Project');
  const ws = await import('../../controllers/workspaceController');
  const mc = await import('../../controllers/meetingController');
  const ac = await import('../../controllers/meetingAssistantController');
  const nc = await import('../../controllers/meetingNotesController');
  const fc = await import('../../controllers/meetingFollowUpController');
  const memc = await import('../../controllers/meetingMemoryController');
  const sc = await import('../../controllers/sessionController');
  const mem = await import('../meetingMemory');
  const pol = await import('../meetingPolicy');
  const run = await import('../connectors/runAction');
  const { agentView } = await import('../connectors/agentState');
  const { runAutopilot } = await import('../connectors/autopilot');
  const q = await import('../../queues/meetingReminderQueue');

  const tag = Date.now().toString(36);
  const [owner, editor, outsider, guest, other] = await User.create([
    { name: 'Olga Owner', email: `olga-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Ed Editor', email: `ed-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Sam Lee', email: `sam-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Gus Guest', email: `gus-${tag}@guest.invalid`, provider: 'guest' },
    { name: 'Other Team', email: `oth-${tag}@example.test`, provider: 'local', emailVerified: true },
  ]);
  const [O, E, X, G, T] = [owner, editor, outsider, guest, other].map((u) => String(u._id));
  const team = await Workspace.create({ name: `Policy team ${tag}`, ownerId: owner._id, members: [{ userId: owner._id, role: 'owner' }, { userId: editor._id, role: 'editor' }] });
  const W = String(team._id);
  const otherWs = await Workspace.create({ name: `Other ${tag}`, ownerId: other._id, members: [{ userId: other._id, role: 'owner' }] });
  const show = await Project.create({ userId: owner._id, workspaceId: team._id, name: 'Team show' });
  const otherShow = await Project.create({ userId: other._id, workspaceId: otherWs._id, name: 'Other show' });
  const base = { kind: 'meeting', date: new Date(), startTime: '10:00', endTime: '10:30', timezone: 'UTC' };
  const crew = [{ userId: outsider._id, name: 'Sam Lee', role: 'guest' }, { userId: guest._id, name: 'Gus Guest', role: 'guest' }, { userId: owner._id, name: 'Olga Owner', role: 'producer' }];
  const s1 = await Session.create({ ...base, userId: editor._id, name: 'Editor sync', projectId: show._id, crew });
  const s2 = await Session.create({ ...base, userId: other._id, name: 'Other sync', projectId: otherShow._id });
  const sid = String(s1._id);
  const put = (user: string, body: unknown) => call(ws.putMeetingPolicy as Handler, user, { params: { id: W }, body });
  const chunk = (user: string) => call(mc.postChunk as Handler, user, { params: { sessionId: sid }, body: AUDIO, query: { start: 'x' }, headers: { 'content-type': 'audio/webm' } });
  const made: mongoose.Types.ObjectId[] = [];

  try {
    // ---- Who reads, who changes, the audit ----
    const asEditor = await call(ws.getMeetingPolicy as Handler, E, { params: { id: W } });
    const pol0 = asEditor.body.policy as Record<string, unknown> | undefined;
    check(asEditor.status === 200 && asEditor.body.canManage === false && Array.isArray(asEditor.body.audit) && (asEditor.body.audit as unknown[]).length === 0 && pol0?.transcribe === 'everyone', 'a member reads the rules in force, no history', asEditor);
    check((await call(ws.getMeetingPolicy as Handler, X, { params: { id: W } })).status === 404, 'not a member: 404');
    check((await put(E, { memory: false })).status === 403, 'an editor cannot change the rules');
    check((await put(X, { memory: false })).status === 404, 'a non-member cannot change the rules');
    check((await put(O, { memroy: false })).status === 400, 'a typo is refused, not saved');
    const first = await put(O, { transcribe: 'admins' });
    check(first.status === 200 && (first.body.changes as unknown[]).length === 1, 'the owner changes a rule', first);
    const audit = await MeetingPolicyAudit.find({ workspaceId: team._id }).lean();
    check(audit.length === 1 && String(audit[0].actorId) === O && audit[0].changes[0].key === 'transcribe' && audit[0].changes[0].to === 'admins', 'the change is audited with who and what', audit);
    check((await put(O, { transcribe: 'admins' })).body.changes instanceof Array && (await MeetingPolicyAudit.countDocuments({ workspaceId: team._id })) === 1, 'saving the same again audits nothing');
    const asOwner = await call(ws.getMeetingPolicy as Handler, O, { params: { id: W } });
    check(asOwner.body.canManage === true && (asOwner.body.audit as Array<{ by: string }>)[0]?.by === 'Olga Owner', 'owners see the history by name', asOwner.body.audit);

    // ---- Transcription ----
    const live = await call(mc.getLiveMeeting as Handler, E, { params: { sessionId: sid } });
    const liveMeeting = await Meeting.findOne({ sessionId: s1._id, status: 'live' });
    if (liveMeeting) made.push(liveMeeting._id as mongoose.Types.ObjectId);
    check(String(liveMeeting?.workspaceId) === W, 'a new meeting is stamped with its workspace');
    const lp = live.body.policy as { transcribe: boolean; you: { transcribed: boolean; reason: string | null } };
    check(lp.transcribe === false && lp.you.transcribed === false && Boolean(lp.you.reason), 'admins only, editor host: the room is told it is not transcribed', lp);
    const c1 = await chunk(E);
    check(c1.status === 403 && c1.body.code === 'host-not-allowed', 'admins only: the editor host\'s audio refused before it is read', c1);
    await put(O, { transcribe: 'everyone', guests: 'skip' });
    const c2 = await chunk(X);
    check(c2.status === 403 && c2.body.code === 'guest-skipped', 'outside guests skipped: an outside account refused', c2);
    check((await chunk(G)).body.code === 'guest-skipped', 'outside guests skipped: a join-link guest refused');
    const c3 = await chunk(E);
    check(c3.status === 400 && /timing/i.test(String(c3.body.message)), 'a member passes the policy (stopped later only by the bad test timing)', c3);
    const gl = await call(mc.getLiveMeeting as Handler, G, { params: { sessionId: sid } });
    const gp = gl.body.policy as { you: { transcribed: boolean; guest: boolean }; notice: string[] };
    check(gp.you.transcribed === false && gp.you.guest === true && gp.notice.some((l) => l.includes('guest')), 'the guest is told: not transcribed, no page afterwards', gp);
    const join = await call(sc.joinByToken as Handler, '', { params: { token: s1.shareToken } });
    const js = join.body.session as { kind?: string; meetingTranscribed?: boolean; meetingNotice?: string[] } | undefined;
    check(js?.kind === 'meeting' && js.meetingTranscribed === false && Boolean(js.meetingNotice?.some((l) => l.includes('guest'))), 'join page before sign-in: a meeting, not transcribed for a guest, no page afterwards', js);
    await put(O, { transcribe: 'off', guests: 'transcribe' });
    check((await chunk(E)).body.code === 'policy-off', 'transcription off: nobody\'s audio is read');
    await put(O, { transcribe: 'everyone' });

    // ---- Assistant ceiling ----
    await put(O, { assistant: 'off' });
    const a1 = await call(ac.putAssistant as Handler, E, { params: { sessionId: sid }, body: { enabled: true } });
    check(a1.status === 403 && a1.body.code === 'policy', 'assistant off: the host cannot turn it on', a1);
    const a2 = await call(ac.postAsk as Handler, E, { params: { sessionId: sid }, body: { question: 'catch me up' } });
    check(a2.status === 403 && a2.body.code === 'policy', 'assistant off: asking refused', a2);
    const a3 = await call(ac.getAssistant as Handler, E, { params: { sessionId: sid } });
    check((a3.body.settings as { enabled: boolean }).enabled === false && a3.body.canAsk === false && a3.body.policy === 'off', 'assistant off: the GET says so', a3.body);
    await put(O, { assistant: 'host' });
    const a4 = await call(ac.putAssistant as Handler, E, { params: { sessionId: sid }, body: { who: 'everyone' } });
    check(a4.status === 403, 'host only: "Everyone" refused');
    check((await call(ac.postAsk as Handler, X, { params: { sessionId: sid }, body: { question: 'catch me up' } })).status === 403, 'host only: someone else cannot ask');
    await put(O, { assistant: 'everyone', aiWriting: false });
    const a5 = await call(ac.postAsk as Handler, X, { params: { sessionId: sid }, body: { question: 'catch me up' } });
    check(a5.status === 200 && a5.body.ai === 'off' && (a5.body.ask as { mode: string }).mode === 'rules', 'AI writing off: the answer is read by rules', a5.body);
    check((await call(ac.getAssistant as Handler, E, { params: { sessionId: sid } })).body.aiAvailable === false, 'AI writing off: the panel does not offer AI');

    // ---- "Don't remember what I say" (live) ----
    const rm = await call(mc.postRememberMe as Handler, X, { params: { sessionId: sid }, body: { remember: false } });
    check(rm.status === 200 && (rm.body.meeting as { unremembered: string[] }).unremembered.includes(X), 'Sam asks not to be remembered', rm.body);

    // ---- An ended meeting for the rest ----
    const ended = await Meeting.create({
      sessionId: s1._id, workspaceId: team._id, userId: editor._id, name: 'Editor sync', status: 'ended', startedAt: new Date(Date.now() - 3600_000), endedAt: new Date(),
      people: [{ userId: E, name: 'Ed Editor' }, { userId: X, name: 'Sam Lee' }, { userId: G, name: 'Gus Guest' }], unremembered: [X],
      lines: [
        { id: 'l0', userId: E, name: 'Ed Editor', startMs: 0, endMs: 3000, text: 'We agreed to launch in January. I will send the deck by Friday.' },
        { id: 'l1', userId: X, name: 'Sam Lee', startMs: 4000, endMs: 9000, text: "I'm out next week for the conference." },
      ],
      notes: { summary: 'Launch plan', decisions: [{ id: 'd1', text: 'Launch in January' }], actions: [{ id: 'a1', text: 'Send the deck', owner: 'Ed Editor', ownerUserId: E, done: false }], source: 'edited', writtenAt: new Date() },
    });
    made.push(ended._id as mongoose.Types.ObjectId);
    const mid = String(ended._id);

    // AI writing off (still): notes, drafts, memory facts.
    const w1 = await call(nc.postWrite as Handler, E, { params: { id: mid }, body: { with: 'ai' } });
    check(w1.status === 403 && w1.body.code === 'policy', 'AI writing off: "Write with AI" refused at the server', w1);
    const w2 = await call(fc.postDraft as Handler, E, { params: { id: mid }, body: { kind: 'followup', with: 'ai' } });
    check(w2.status === 403 && w2.body.code === 'policy', 'AI writing off: AI draft refused', w2);
    check((await call(nc.postWrite as Handler, E, { params: { id: mid }, body: { with: 'auto' } })).status === 200, 'AI writing off: notes from the transcript still work');
    const gm = await call(mc.getMeeting as Handler, E, { params: { id: mid } });
    check(gm.body.aiAvailable === false && gm.body.aiOff === true, 'the meeting page is told AI is off', gm.body);
    llmCalls = 0;
    const kept = await mem.syncMeetingMemory(mid, { ai: true, llm: spyLlm });
    check(kept === 1 && llmCalls === 0, 'AI writing off: memory built by rules, the model never called', { kept, llmCalls });
    const factsAboutSam = await MeetingMemory.countDocuments({ meetingId: ended._id, kind: 'person', 'about.userId': X });
    check(factsAboutSam === 0, 'Sam asked not to be remembered: no fact about him is kept', factsAboutSam);
    await Meeting.updateOne({ _id: ended._id }, { $set: { unremembered: [] } });
    await put(O, { aiWriting: true });
    llmCalls = 0;
    await mem.syncMeetingMemory(mid, { ai: true, llm: spyLlm });
    check(llmCalls === 1 && (await MeetingMemory.countDocuments({ meetingId: ended._id, kind: 'person', 'about.userId': X })) > 0, 'control: with both allowed the model is asked and Sam\'s fact is kept');
    const moments = [{ meetingId: mid }, { meetingId: String(new mongoose.Types.ObjectId()) }];
    check((await pol.aiAllowedMoments(moments)).length === 1, 'moments: an unknown meeting never goes to the model');
    await put(O, { aiWriting: false });
    check((await pol.aiAllowedMoments(moments)).length === 0, 'moments of an AI-off workspace never go to the model');
    await put(O, { aiWriting: true });

    // Memory off.
    await put(O, { memory: false });
    await MeetingMemory.deleteMany({ meetingId: ended._id });
    check(await mem.syncMeetingMemory(mid) === 0 && (await MeetingMemory.countDocuments({ meetingId: ended._id })) === 0, 'memory off: nothing kept for anyone');
    const m1 = await call(memc.putMeetingMemory as Handler, X, { params: { id: mid }, body: { remember: true } });
    check(m1.status === 403 && m1.body.code === 'policy', 'memory off: opting in refused', m1);
    check((await call(memc.putMeetingMemory as Handler, X, { params: { id: mid }, body: { remember: false } })).status === 200, 'memory off: forgetting still works');
    await put(O, { memory: true });

    // Tools and autopilot.
    await put(O, { tools: { linear: false, slack: false }, autopilot: false });
    const cfg = { creds: { linear: { clientId: 'a', clientSecret: 'b' }, slack: { clientId: 'a', clientSecret: 'b' } }, publicApiUrl: '', frontendUrl: 'http://localhost:3000' };
    const fresh = await Meeting.findById(ended._id);
    const view = fresh ? await agentView(fresh, E, true, cfg) : null;
    check(Boolean(view?.needs.some((n) => n.tool === 'linear' && n.state === 'blocked')) && Boolean(view?.needs.some((n) => n.tool === 'slack' && n.state === 'blocked')), 'blocked tools say so instead of offering Connect', view?.needs);
    const r1 = fresh ? await run.approve(fresh, E, true, 'task:linear:a1', {}, 'manual', { http: async () => { throw new Error('no network'); }, cfg }).catch((e: unknown) => e) : null;
    check(r1 instanceof run.AgentRefusal && r1.status === 403 && r1.code === 'policy', 'a blocked tool never runs, even on a direct call', r1);
    await put(O, { tools: { linear: true, slack: true } });
    const r2 = fresh ? await run.approve(fresh, E, true, 'task:linear:a1', {}, 'autopilot', { http: async () => { throw new Error('no network'); }, cfg }).catch((e: unknown) => e) : null;
    check(r2 instanceof run.AgentRefusal && r2.code === 'policy', 'autopilot off: an autopilot run refused', r2);
    check(await runAutopilot(mid, { http: async () => { throw new Error('no network'); }, cfg }) === 0, 'autopilot off: nothing runs at meeting end');
    await put(O, { autopilot: true });

    // Share by link.
    await put(O, { shareByLink: false });
    const sh1 = await call(nc.postShare as Handler, E, { params: { id: mid } });
    check(sh1.status === 403 && sh1.body.code === 'policy', 'share by link off: no link made', sh1);
    await Meeting.updateOne({ _id: ended._id }, { $set: { shareToken: `tok${tag}` } });
    const sh2 = await call(nc.getShare as Handler, E, { params: { id: mid } });
    check(sh2.body.allowed === false && (sh2.body.share as { link: string | null }).link === null, 'share by link off: an old link is not offered', sh2.body);
    const sh3 = await call(nc.postOpenShared as Handler, T, { params: { id: mid }, body: { token: `tok${tag}` } });
    check(sh3.status === 404 && !(await Meeting.findById(ended._id).lean())?.sharedWith.includes(T), 'share by link off: an old link opens nothing', sh3);
    await put(O, { shareByLink: true });
    check((await call(nc.postOpenShared as Handler, T, { params: { id: mid }, body: { token: `tok${tag}` } })).status === 200, 'control: allowed again, the link opens');

    // Guests get no page.
    check((await call(mc.getMeeting as Handler, G, { params: { id: mid } })).status === 404, 'a join-link guest in the meeting gets no page');
    check((await call(mc.getMeeting as Handler, X, { params: { id: mid } })).status === 200, 'an outside account that was in it still reads it');

    // ---- Retention ----
    const day = 86400_000;
    const oldM = await Meeting.create({ sessionId: s1._id, workspaceId: team._id, userId: editor._id, name: 'Old sync', status: 'ended', startedAt: new Date(Date.now() - 41 * day), endedAt: new Date(Date.now() - 40 * day) });
    const legacy = await Meeting.create({ sessionId: s1._id, userId: editor._id, name: 'Before policies', status: 'ended', startedAt: new Date(Date.now() - 51 * day), endedAt: new Date(Date.now() - 50 * day) });
    const elsewhere = await Meeting.create({ sessionId: s2._id, workspaceId: otherWs._id, userId: other._id, name: 'Other old', status: 'ended', startedAt: new Date(Date.now() - 41 * day), endedAt: new Date(Date.now() - 40 * day) });
    made.push(oldM._id as mongoose.Types.ObjectId, legacy._id as mongoose.Types.ObjectId, elsewhere._id as mongoose.Types.ObjectId);
    await MeetingAsk.create({ meetingId: oldM._id, sessionId: s1._id, userId: editor._id, name: 'Ed', question: 'q', via: 'text', mode: 'rules', intent: 'summary', answer: 'a' });
    await MeetingMemory.create({ userId: editor._id, meetingId: oldM._id, sessionId: s1._id, kind: 'summary', source: 'auto', text: 'old gist', meetingName: 'Old sync', meetingAt: oldM.startedAt });
    await AgentAction.create({ meetingId: oldM._id, userId: editor._id, key: 'recap:slack', kind: 'recap', tool: 'slack', title: 'Post', status: 'skipped', how: 'manual' });
    const ret = await put(O, { retentionDays: 30 });
    check(ret.status === 200 && ret.body.purging === true, 'a shorter retention starts the purge', ret.body);
    for (let i = 0; i < 40 && (await Meeting.exists({ _id: oldM._id })); i++) await sleep(100);
    check(!(await Meeting.exists({ _id: oldM._id })), 'the meeting past retention is deleted');
    check(!(await Meeting.exists({ _id: legacy._id })), 'a meeting from before policies is found and deleted too');
    check((await MeetingAsk.countDocuments({ meetingId: oldM._id })) === 0 && (await MeetingMemory.countDocuments({ meetingId: oldM._id })) === 0 && (await AgentAction.countDocuments({ meetingId: oldM._id })) === 0, 'its questions, memory and agent actions go with it');
    check(Boolean(await Meeting.exists({ _id: ended._id })), 'a recent meeting stays');
    check(Boolean(await Meeting.exists({ _id: elsewhere._id })), 'another workspace\'s old meeting stays');
    const longer = await put(O, { retentionDays: 365 });
    check(longer.body.purging === false, 'a longer retention purges nothing');
    check((await MeetingPolicyAudit.countDocuments({ workspaceId: team._id })) >= 15, 'every change is in the audit');
  } finally {
    await Promise.all([
      Meeting.deleteMany({ $or: [{ _id: { $in: made } }, { sessionId: { $in: [s1._id, s2._id] } }] }),
      MeetingAsk.deleteMany({ sessionId: { $in: [s1._id, s2._id] } }),
      MeetingMemory.deleteMany({ sessionId: { $in: [s1._id, s2._id] } }),
      MeetingMemory.deleteMany({ userId: { $in: [owner._id, editor._id, outsider._id, guest._id, other._id] } }),
      AgentAction.deleteMany({ meetingId: { $in: made } }),
      MeetingPolicyAudit.deleteMany({ workspaceId: { $in: [team._id, otherWs._id] } }),
      Session.deleteMany({ _id: { $in: [s1._id, s2._id] } }),
      Project.deleteMany({ _id: { $in: [show._id, otherShow._id] } }),
      Workspace.deleteMany({ $or: [{ _id: { $in: [team._id, otherWs._id] } }, { personalOf: { $in: [owner._id, editor._id, outsider._id, guest._id, other._id] } }] }),
      User.deleteMany({ _id: { $in: [owner._id, editor._id, outsider._id, guest._id, other._id] } }),
    ]);
    const { Activity } = await import('../../models/Activity');
    await Activity.deleteMany({ workspaceId: { $in: [team._id, otherWs._id] } }).catch(() => undefined);
    await q.meetingReminderQueue.close();
    await closeCheckDb();
  }
  process.stdout.write(`meeting-policy-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => {
  process.stdout.write(`FAIL crashed ${(error as Error).stack ?? String(error)}\n`);
  process.exit(1);
});
