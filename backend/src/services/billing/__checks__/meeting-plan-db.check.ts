/**
 * A meeting's plan against a real Mongo (services/billing/meetingSeats.ts,
 * docs/PRICING.md "Meetings"):
 *  - size: a meeting holds its payer's `meetingMaxParticipants` (Creator 10,
 *    Pro 25, trial 100); the next guest is refused with "This meeting is
 *    full." and the crew is told why; the host and co-hosts always get in;
 *    someone already in is not refused; a meeting without a payer takes
 *    nobody new; a guest's own plan never matters; USAGE_ENFORCE off = no
 *    limit; the join link refuses before a guest identity is made; admitting
 *    from the waiting room stops at the cap;
 *  - presence is the studio sockets united with the LiveKit room (a stand-in
 *    LiveKit): LiveKit-only people count, one person in both counts once,
 *    phones/egress do not count, LiveKit unreachable lets nobody new in
 *    (503 meeting-unavailable at the link and token, admit holds guests);
 *  - automatic work after a meeting: connector autopilot only on Pro,
 *    Business and the trial (402 plan-feature otherwise; a manual approve on
 *    Creator is not refused for the plan), the autopilot run and the AI part
 *    of memory skip quietly on Creator / read-only / no payer, a due-date
 *    reminder is not sent for a read-only payer; the autopilot switch route
 *    refuses Creator (402 plan-feature).
 *
 *   run:   npx tsx src/services/billing/__checks__/meeting-plan-db.check.ts
 *   needs: CHECK_MONGO_URI (own mongod; a database of its own, dropped at the
 *          end) and a throwaway redis-server at REDIS_HOST/REDIS_PORT (the
 *          reminder queue is loaded). Email goes to a temporary outbox.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-meeting-plan-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
process.env.USAGE_ENFORCE = 'true';
dotenv.config();
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import type { Server } from 'socket.io';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import type { LlmClient } from '../../llm';
import type { JsonCall, JsonResult } from '../../llm/types';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

const DAY = 86_400_000;
type Id = mongoose.Types.ObjectId;
const oid = () => new mongoose.Types.ObjectId();

/** A stand-in socket server: `present` are the people in the studio; what the crew was told is kept. */
function fakeIo(present: string[]): { io: Server; told: Array<{ room: string; event: string; data: { message?: string } }> } {
  const told: Array<{ room: string; event: string; data: { message?: string } }> = [];
  const io = {
    in: () => ({ fetchSockets: async () => present.map((userId) => ({ data: { userId } })) }),
    to: (room: string) => ({ emit: (event: string, data: { message?: string }) => { told.push({ room, event, data }); return true; } }),
  } as unknown as Server;
  return { io, told };
}
const people = (n: number) => Array.from({ length: n }, () => String(oid()));

async function load() {
  return {
    env: (await import('../../../config/env')).env,
    User: (await import('../../../models/User')).default,
    Workspace: (await import('../../../models/Workspace')).Workspace,
    Project: (await import('../../../models/Project')).Project,
    Session: (await import('../../../models/Session')).default,
    Meeting: (await import('../../../models/Meeting')).default,
    seats: await import('../meetingSeats'),
    lobby: await import('../../meetingLobby'),
    entry: await import('../../../controllers/sessionEntryController'),
    gate: await import('../../../middleware/planGate'),
    payers: await import('../payers'),
    runAction: await import('../../connectors/runAction'),
    autopilot: await import('../../connectors/autopilot'),
    memory: await import('../../meetingMemory'),
    reminder: await import('../../meetingReminderSend'),
  };
}
type M = Awaited<ReturnType<typeof load>>;
const setEnforce = (m: M, on: boolean) => { (m.env as { USAGE_ENFORCE: boolean }).USAGE_ENFORCE = on; };

const PAID = (plan: string) => ({ trialEndsAt: new Date(Date.now() - 40 * DAY), billing: { status: 'active', plan, subscriptionId: `sub_${plan}_${Date.now()}` } });
const ACCOUNTS: Record<string, Record<string, unknown>> = {
  creator: PAID('creator'), pro: PAID('pro'), business: PAID('business'),
  trial: { trialEndsAt: new Date(Date.now() + 10 * DAY) },
  readOnly: { trialEndsAt: new Date(Date.now() - DAY) },
};

async function person(m: M, name: string, over: Record<string, unknown>): Promise<Id> {
  const u = await m.User.create({ name, email: `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@cue.check`, provider: 'local', emailVerified: true, ...over });
  return u._id as Id;
}

/** A meeting in its payer's workspace: the workspace, the show, the session (with a guest-link token) and the meeting row. */
async function meetingOf(m: M, payer: Id, extra: Record<string, unknown> = {}) {
  const ws = oid(); const show = oid(); const ses = oid();
  await m.Workspace.collection.insertOne({ _id: ws, name: 'W', ownerId: payer, members: [{ userId: payer, role: 'owner', joinedAt: new Date() }] });
  await m.Project.collection.insertOne({ _id: show, userId: payer, workspaceId: ws, name: 'Team' });
  const token = `t${String(ses)}`;
  await m.Session.collection.insertOne({ _id: ses, userId: payer, projectId: show, name: 'Standup', kind: 'meeting', shareToken: token, status: 'active', crew: [], ...extra });
  const meeting = await m.Meeting.create({ sessionId: ses, workspaceId: ws, userId: payer, name: 'Standup', status: 'ended', startedAt: new Date(Date.now() - 3600_000), endedAt: new Date(), people: [{ userId: String(payer), name: 'Host' }], lines: [{ id: 'l0', userId: String(payer), name: 'Host', startMs: 0, endMs: 3000, text: 'We agreed to ship on Friday.' }] });
  return { ws, show, ses, token, meeting };
}

async function sessionDoc(m: M, id: Id) {
  return (await m.Session.findById(id))!;
}

async function size(m: M, ids: Record<string, Id>): Promise<void> {
  const guestOwnPlan = await person(m, 'guest-ended', ACCOUNTS.readOnly);
  for (const [plan, cap] of [['creator', 10], ['pro', 25], ['trial', 100], ['business', 300]] as const) {
    const { ses } = await meetingOf(m, ids[plan]);
    const s = await sessionDoc(m, ses);
    const atCapLessOne = fakeIo(people(cap - 1));
    check(await m.seats.refuseMeetingSeat(s, String(guestOwnPlan), 'guest', atCapLessOne.io) === null, `${plan}: the ${cap}th person gets in (a guest with an ended trial of their own)`);
    const full = fakeIo(people(cap));
    const refused = await m.seats.refuseMeetingSeat(s, String(oid()), 'guest', full.io);
    check(refused?.code === 'meeting-full' && refused.status === 403 && refused.message === 'This meeting is full.', `${plan}: at ${cap} the next guest is told it is full`, refused);
    const crew = full.told.find((t) => t.event === 'meeting-full');
    check(crew?.room === `studio:${String(ses)}:control` && (crew.data.message ?? '').includes(`up to ${cap} people`), `${plan}: the host and co-hosts are told why`, full.told);
    check(await m.seats.refuseMeetingSeat(s, String(ids[plan]), 'host', fakeIo(people(cap + 3)).io) === null
      && await m.seats.refuseMeetingSeat(s, String(oid()), 'producer', fakeIo(people(cap + 3)).io) === null, `${plan}: host and co-hosts always get in`);
    const inside = people(cap);
    check(await m.seats.refuseMeetingSeat(s, inside[0], 'guest', fakeIo(inside).io) === null, `${plan}: someone already in (reconnect, second tab) is not refused`);
  }
  // A show is never limited here.
  const { ses: showSes } = await meetingOf(m, ids.creator);
  await m.Session.updateOne({ _id: showSes }, { $set: { kind: 'show' } });
  check(await m.seats.refuseMeetingSeat(await sessionDoc(m, showSes), String(oid()), 'guest', fakeIo(people(40)).io) === null, 'a show is not limited by the meeting size');
  // Fail closed: a meeting session with no host and no show has no payer, so nobody new gets in.
  const orphan = oid();
  await m.Session.collection.insertOne({ _id: orphan, name: 'Orphan', kind: 'meeting', shareToken: `t${String(orphan)}`, status: 'active', crew: [] });
  const none = await m.seats.refuseMeetingSeat(await sessionDoc(m, orphan), String(oid()), 'guest', fakeIo([]).io);
  check(none?.code === 'meeting-full', 'no payer: nobody new gets in (fail closed)', none);
  // USAGE_ENFORCE off: no limit at all.
  setEnforce(m, false);
  const { ses: offSes } = await meetingOf(m, ids.creator);
  check(await m.seats.refuseMeetingSeat(await sessionDoc(m, offSes), String(oid()), 'guest', fakeIo(people(500)).io) === null, 'USAGE_ENFORCE off: no size limit');
  check((await m.seats.meetingCapOf(String(offSes))).cap === null, 'USAGE_ENFORCE off: no cap');
  setEnforce(m, true);
}

/**
 * Presence beyond the studio sockets (security review 2026-12-19): someone
 * connected to LiveKit with no studio socket still counts, one person in both
 * counts once, and LiveKit unreachable lets nobody new in.
 */
async function livekitPresence(m: M, ids: Record<string, Id>): Promise<void> {
  const { ses } = await meetingOf(m, ids.creator);
  const s = await sessionDoc(m, ses);
  const sid = String(ses);
  const asked: string[] = [];
  const room = (list: string[]) => m.seats.useRoomPeopleForChecks(async (r) => { asked.push(r); return list; });

  // Ten connected straight to LiveKit, no studio socket at all: full.
  room(people(10));
  const lkOnly = await m.seats.refuseMeetingSeat(s, String(oid()), 'guest', fakeIo([]).io);
  check(lkOnly?.code === 'meeting-full', 'LiveKit only: 10 in the room with no studio socket count, the next guest is refused', lkOnly);
  check(asked.every((r) => r === sid), 'LiveKit is asked about the meeting\'s main room', asked);

  // The same six in both places count once: 6 + 3 LiveKit-only = 9, so one more gets in; 6 + 4 = 10 is full.
  const both = people(6);
  room([...both, ...people(3)]);
  check((await m.seats.presentIn(sid, fakeIo(both).io))?.size === 9, 'union: a person with a socket and a LiveKit seat counts once');
  check(await m.seats.refuseMeetingSeat(s, String(oid()), 'guest', fakeIo(both).io) === null, 'union: 9 people, the 10th gets in');
  room([...both, ...people(4)]);
  check((await m.seats.refuseMeetingSeat(s, String(oid()), 'guest', fakeIo(both).io))?.code === 'meeting-full', 'union: 10 people, the next is refused');
  // A reconnect: the caller is in LiveKit already and is not counted against themselves.
  const tenth = people(1)[0];
  room([...both, ...people(3), tenth]);
  check(await m.seats.refuseMeetingSeat(s, tenth, 'guest', fakeIo(both).io) === null, 'union: someone already in LiveKit is not refused on reconnect');
  // Phones used as cameras and egress are not people.
  room([...people(9), `phone:${String(oid())}`, 'EG_abc123', 'agent-x']);
  check((await m.seats.presentIn(sid, fakeIo([]).io))?.size === 9, 'phones, egress and agents are not counted');

  // LiveKit unreachable: nobody new in (503), the host and co-hosts still in, admit holds the guests.
  m.seats.useRoomPeopleForChecks(async () => { throw new Error('connect ECONNREFUSED'); });
  const down = await m.seats.refuseMeetingSeat(s, String(oid()), 'guest', fakeIo([]).io);
  check(down?.status === 503 && down.code === 'meeting-unavailable', 'LiveKit unreachable: a new guest is refused (fail closed)', down);
  check(await m.seats.refuseMeetingSeat(s, String(ids.creator), 'host', fakeIo([]).io) === null && await m.seats.refuseMeetingSeat(s, String(oid()), 'producer', fakeIo([]).io) === null, 'LiveKit unreachable: host and co-hosts still get in');
  const { ses: lobbySes } = await meetingOf(m, ids.creator, { meetingRoom: { waitingRoom: true, locked: false } });
  for (const id of people(2)) await m.lobby.knock(String(lobbySes), { userId: id, name: 'Knock', role: 'guest' });
  check((await m.lobby.admit(String(lobbySes), { all: true })).length === 0, 'LiveKit unreachable: admit lets no guest in');
  const { token } = await meetingOf(m, ids.creator);
  const link = await enter(m, token, 'Down Guest');
  check(link.status === 503 && link.body.code === 'meeting-unavailable' && link.body.full === false, 'LiveKit unreachable: the join link refuses (503)', link);
  setEnforce(m, false);
  check(await m.seats.refuseMeetingSeat(s, String(oid()), 'guest', fakeIo([]).io) === null, 'USAGE_ENFORCE off: LiveKit is not asked, nobody refused');
  setEnforce(m, true);
  room([]);
}

interface Out { status: number; body: Record<string, unknown> }
async function enter(m: M, token: string, name: string): Promise<Out> {
  const out: Out = { status: 200, body: {} };
  const res = { locals: {}, status(s: number) { out.status = s; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; }, cookie() { return res; } } as unknown as Response;
  await m.entry.enterSession({ params: { token }, body: { name }, headers: {}, cookies: {} } as unknown as Request, res);
  return out;
}

async function joinLinkAndLobby(m: M, ids: Record<string, Id>): Promise<void> {
  // The join link of a meeting with no payer: refused before any guest identity is made.
  const orphan = oid();
  await m.Session.collection.insertOne({ _id: orphan, name: 'Orphan', kind: 'meeting', shareToken: `t${String(orphan)}`, status: 'active', crew: [] });
  const before = await m.User.countDocuments({ provider: 'guest' });
  const r = await enter(m, `t${String(orphan)}`, 'Late Guest');
  check(r.status === 403 && r.body.code === 'meeting-full' && r.body.full === true && r.body.message === 'This meeting is full.', 'join link at the size: 403 meeting-full, the calm line', r);
  check(await m.User.countDocuments({ provider: 'guest' }) === before, 'no guest identity is made for a full meeting');
  // A Creator meeting with nobody in it: the join link seats a guest.
  const { token } = await meetingOf(m, ids.creator);
  const ok = await enter(m, token, 'Early Guest');
  check(ok.status === 200 && ok.body.role === 'guest', 'join link under the size: seated', ok);

  // Waiting room on a Creator meeting (10): twelve knocks, Admit all seats ten (no one in the studio in this check).
  const { ses } = await meetingOf(m, ids.creator, { meetingRoom: { waitingRoom: true, locked: false } });
  const knockers = people(12);
  for (const [n, id] of knockers.entries()) await m.lobby.knock(String(ses), { userId: id, name: `Knock ${n}`, role: 'guest' });
  const seated = await m.lobby.admit(String(ses), { all: true });
  const left = (await m.Session.findById(ses).lean<{ waiting?: unknown[] }>())?.waiting ?? [];
  check(seated.length === 10 && left.length === 2, 'admit all stops at the plan size; the rest keep waiting', { seated: seated.length, left: left.length });
  check(seated.every((id, i) => id === knockers[i]), 'first knock first');
  setEnforce(m, false);
  const more = await m.lobby.admit(String(ses), { all: true });
  check(more.length === 2, 'USAGE_ENFORCE off: admit lets everyone in');
  setEnforce(m, true);
}

const fakeLlm = (calls: { n: number }): LlmClient => ({
  available: true,
  async generateJson<T>(_call: JsonCall<T>): Promise<JsonResult<T>> {
    calls.n++;
    return { value: { facts: [] } as T, model: 'fake', inputTokens: 1, outputTokens: 1 };
  },
});

async function automation(m: M, ids: Record<string, Id>): Promise<void> {
  const levels: Record<string, string> = {};
  for (const plan of ['creator', 'pro', 'business', 'trial', 'readOnly']) levels[plan] = await m.seats.meetingAutomationOf((await meetingOf(m, ids[plan])).meeting);
  check(levels.pro === 'full' && levels.business === 'full' && levels.trial === 'full', 'Pro, Business, trial: autopilot', levels);
  check(levels.creator === 'manual-only' && levels.readOnly === 'none', 'Creator manual only, read-only nothing', levels);
  check(await m.seats.meetingAutomationOf({ sessionId: oid() }) === 'none' && await m.seats.meetingAutomationOf(null) === 'none', 'no payer: nothing automatic (fail closed)');
  // The meeting's payer (its workspace owner), never whoever acts on it.
  const creatorMeeting = (await meetingOf(m, ids.creator)).meeting;
  check(await m.payers.meetingPayerOf(creatorMeeting) === String(ids.creator), 'the payer is the meeting workspace\'s owner');

  // Approve by autopilot: refused for the plan on Creator and read-only; allowed past the plan check on Pro.
  const code = async (plan: string, how: 'manual' | 'autopilot') => {
    const { meeting } = await meetingOf(m, ids[plan]);
    try { await m.runAction.approve(meeting, String(ids[plan]), true, 'task:linear:nope', {}, how); return 'ran'; } catch (e) { return `${(e as { status?: number }).status}:${(e as { code?: string }).code}`; }
  };
  check(await code('creator', 'autopilot') === '402:plan-feature', 'Creator: autopilot approve is refused (402 plan-feature)');
  check(await code('readOnly', 'autopilot') === '402:plan-feature', 'read-only: autopilot approve is refused');
  check(await code('pro', 'autopilot') === '404:not-proposed', 'Pro: autopilot passes the plan check');
  check(await code('creator', 'manual') === '404:not-proposed', 'Creator: a manual one-click approve is not refused for the plan');
  check(await m.autopilot.runAutopilot(String(creatorMeeting._id)) === 0, 'Creator: the autopilot run skips quietly');

  // Memory after a meeting: the AI part only with autopilot; read-only keeps nothing.
  for (const [plan, owners, ai] of [['pro', 1, 1], ['creator', 1, 0], ['readOnly', 0, 0]] as const) {
    const calls = { n: 0 };
    const { meeting } = await meetingOf(m, ids[plan]);
    const kept = await m.memory.syncMeetingMemory(String(meeting._id), { ai: true, auto: true, llm: fakeLlm(calls) });
    check(kept === owners && calls.n === ai, `${plan}: memory at the end ${owners ? 'kept' : 'not kept'}, AI ${ai ? 'asked' : 'not asked'}`, { kept, calls: calls.n });
  }
  const calls = { n: 0 };
  const { meeting: ro } = await meetingOf(m, ids.readOnly);
  check(await m.memory.syncMeetingMemory(String(ro._id), { llm: fakeLlm(calls) }) === 1, 'read-only: a person\'s own memory action still works (not automatic)');

  // A due-date reminder: not sent for a read-only payer, sent on Creator.
  for (const [plan, want] of [['readOnly', 'read-only'], ['creator', 'sent']] as const) {
    const { meeting } = await meetingOf(m, ids[plan]);
    const owner = await person(m, `owner-${plan}`, ACCOUNTS.trial);
    const due = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
    const at = new Date(Date.now() - 60_000);
    await m.Meeting.updateOne({ _id: meeting._id }, { $set: { notes: { summary: 'x', decisions: [], source: 'edited', writtenAt: new Date(), actions: [{ id: 'a1', text: 'Ship', ownerUserId: String(owner), due, done: false }] }, reminders: [{ actionId: 'a1', ownerUserId: String(owner), due, at }] } });
    const got = await m.reminder.sendMeetingReminder({ meetingId: String(meeting._id), actionId: 'a1', at: at.getTime() });
    check(got === want, `${plan}: due-date reminder ${want}`, got);
  }

  // The autopilot switch in Settings > Meeting tools: the person's own plan.
  const sw = async (who: Id, on: boolean) => {
    const out = { status: 200, next: false, body: {} as Record<string, unknown> };
    const res = { status(s: number) { out.status = s; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; } } as unknown as Response;
    const mw = m.gate.requireFeature('autopilot', m.payers.PAYER.self, (req) => (req.body as { autopilot?: unknown }).autopilot === true);
    await mw({ user: { userId: String(who) }, params: { tool: 'linear' }, body: { autopilot: on } } as unknown as Request, res, () => { out.next = true; });
    return out;
  };
  const cOn = await sw(ids.creator, true);
  check(cOn.status === 402 && cOn.body.code === 'plan-feature' && !cOn.next, 'Creator turning autopilot on: 402 plan-feature', cOn);
  check((await sw(ids.creator, false)).next && (await sw(ids.pro, true)).next && (await sw(ids.trial, true)).next, 'turning it off is never refused; Pro and the trial may turn it on');
}

async function main(): Promise<void> {
  await openCheckDb('meeting-plan');
  const m = await load();
  try {
    const ids: Record<string, Id> = {};
    for (const [k, over] of Object.entries(ACCOUNTS)) ids[k] = await person(m, k, over);
    // No LiveKit here: an empty room unless a case says otherwise.
    m.seats.useRoomPeopleForChecks(async () => []);
    await size(m, ids);
    await joinLinkAndLobby(m, ids);
    await livekitPresence(m, ids);
    await automation(m, ids);
  } finally {
    await closeCheckDb();
    fs.rmSync(OUTBOX, { recursive: true, force: true });
  }
  process.stdout.write(`meeting-plan-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => { process.stdout.write(`meeting-plan-db crashed: ${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
