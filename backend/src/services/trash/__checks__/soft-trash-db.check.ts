/**
 * The Trash for shows, sessions, posts, meetings and meeting memory (agent-soft-delete) against a real
 * Mongo and Redis, through the real HTTP handlers where there is one:
 *  - each delete moves the item to the Trash: hidden from every read (models/trash.ts withSoftDelete),
 *    listed in the Trash, and what depends on it pauses (a show's posts held and review gate closed, a
 *    session's reminder tick skips it, a post's queue turn dropped, a meeting's reminder job removed and
 *    its memory hidden);
 *  - restore is only for whoever could delete (outsider 404, viewer 403, another person's session or
 *    memory 404) and brings the item and its work back (posts released or queued again, the reminder
 *    tick sees the session, the meeting's memory and reminder job return);
 *  - a post that went out is not trashed; a live meeting and an active session cannot be deleted;
 *  - a show in the Trash pauses its upcoming bookings (hidden, no reminders, join link says removed, cannot
 *    be entered or restored alone); restoring the show brings them back with their reminders; deleting it
 *    forever cancels them with the calendar cancellation to guests;
 *  - the purge pass leaves items younger than 30 days and deletes older ones for good.
 *
 *   run:   CHECK_MONGO_URI=... REDIS_HOST=... REDIS_PORT=... npx tsx src/services/trash/__checks__/soft-trash-db.check.ts
 */
import dotenv from 'dotenv';
dotenv.config();
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Mail goes to a throwaway outbox this check reads (the calendar cancellation on purge), whatever backend/.env says.
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-trash-outbox-'));
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { Seeder, check, finish, id, stubR2 } from '../../__checks__/accountSeed';

type Id = mongoose.Types.ObjectId;
const DAY = 86_400_000;
type Out = { status: number; body: Record<string, unknown> };
type Handler = (req: Request, res: Response) => Promise<void>;

async function call(h: Handler, user: Id, params: Record<string, string> = {}, body: unknown = {}): Promise<Out> {
  const out: Out = { status: 200, body: {} };
  const res = { status(c: number) { out.status = c; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; }, setHeader() { return res; }, cookie() { return res; } };
  const req = { user: { userId: String(user) }, params, body, query: {}, method: 'POST', headers: {}, cookies: {} };
  await h(req as unknown as Request, res as unknown as Response);
  return out;
}

async function load() {
  const P = await import('../../../models/Project');
  return {
    User: (await import('../../../models/User')).default, Workspace: (await import('../../../models/Workspace')).Workspace,
    Project: P.Project, Recording: P.Recording, Session: (await import('../../../models/Session')).default,
    Meeting: (await import('../../../models/Meeting')).default, Memory: (await import('../../../models/MeetingMemory')).default,
    SocialPost: (await import('../../../models/SocialPost')).SocialPost,
    trash: await import('../../../controllers/trashController'), project: await import('../../../controllers/projectController'),
    session: await import('../../../controllers/sessionController'), entry: await import('../../../controllers/sessionEntryController'), social: await import('../../../controllers/socialController'),
    meeting: await import('../../../controllers/meetingController'), memory: await import('../../../controllers/meetingMemoryController'),
    links: await import('../links'), purge: await import('../purge'), list: await import('../list'), posts: await import('../../social/posts'),
    reminders: await import('../../inviteReminders'), publishQ: await import('../../../queues/socialPublishQueue'),
    reminderQ: await import('../../../queues/meetingReminderQueue'), reminderId: (await import('../../../utils/meetingReminderRules')).reminderJobId,
  };
}
type M = Awaited<ReturnType<typeof load>>;

interface World { owner: Id; editor: Id; viewer: Id; outsider: Id; ws: Id; show: Id; take: Id; showPost: Id; post: Id; published: Id; session: Id; showSession: Id; showToken: string; meeting: Id; memFromMeeting: Id; note: Id }

const raw = (m: { collection: mongoose.Collection }, _id: Id) => m.collection.findOne({ _id });

async function seedPeople(seed: Seeder, m: M) {
  const [owner, editor, viewer, outsider, ws] = [id(), id(), id(), id(), id()];
  for (const [u, n] of [[owner, 'Owner'], [editor, 'Editor'], [viewer, 'Viewer'], [outsider, 'Outsider']] as Array<[Id, string]>) {
    await seed.put(m.User, { _id: u, name: n, email: `${n.toLowerCase()}-${String(u)}@cue.check`, provider: 'local', ...(u === outsider ? {} : { currentWorkspaceId: ws }) });
  }
  await seed.put(m.Workspace, { _id: ws, name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: editor, role: 'editor' }, { userId: viewer, role: 'viewer' }] });
  return { owner, editor, viewer, outsider, ws };
}

async function seedWorld(seed: Seeder, m: M): Promise<World> {
  const p = await seedPeople(seed, m);
  const show = await seed.put(m.Project, { userId: p.owner, workspaceId: p.ws, name: 'Weekly', recordings: [], edits: [], exports: [] });
  const take = await seed.put(m.Recording, { projectId: show, name: 'Take', duration: 60, status: 'ready', tracks: [], participants: [], trackIds: [] });
  await m.Project.updateOne({ _id: show }, { $set: { recordings: [take] } });
  const postBase = { workspaceId: p.ws, userId: p.owner, accountId: id(), platform: 'youtube', accountName: 'Acme', projectId: show, recordingId: take, progress: 0, jobSeq: 1 };
  const later = new Date(Date.now() + 3 * DAY);
  const showPost = await seed.put(m.SocialPost, { ...postBase, source: { kind: 'clip', id: id(), name: 'Clip A' }, status: 'scheduled', scheduledAt: later });
  const post = await seed.put(m.SocialPost, { ...postBase, source: { kind: 'clip', id: id(), name: 'Clip B' }, status: 'scheduled', scheduledAt: later });
  const published = await seed.put(m.SocialPost, { ...postBase, source: { kind: 'clip', id: id(), name: 'Clip C' }, status: 'published' });
  const start = new Date(Date.now() + 20 * 3600_000);
  const day = start.toISOString().slice(0, 10);
  const hhmm = start.toISOString().slice(11, 16);
  const booking = { userId: p.owner, status: 'scheduled', date: new Date(`${day}T00:00:00Z`), startTime: hhmm, endTime: '23:59', timezone: 'UTC', inviteSequence: 0 };
  // A booking of the show: paused while the show is in the Trash (showSessions.ts).
  const showToken = `t${String(id())}`;
  const showSession = await seed.put(m.Session, { ...booking, projectId: show, name: 'Show booking', invitees: [{ email: 'show-guest@cue.check', role: 'guest', invitedAt: new Date() }], shareToken: showToken });
  const session = await seed.put(m.Session, { userId: p.owner, name: 'Booked', status: 'scheduled', date: new Date(`${day}T00:00:00Z`), startTime: hhmm, endTime: '23:59', timezone: 'UTC', invitees: [{ email: 'guest@cue.check', role: 'guest', invitedAt: new Date() }], shareToken: `t${String(id())}`, inviteSequence: 0 });
  const remindAt = new Date(Date.now() + 2 * DAY);
  // A meeting of another session, so purging the session does not take it along.
  const meetingSession = id();
  const meeting = await seed.put(m.Meeting, { sessionId: meetingSession, workspaceId: p.ws, userId: p.owner, name: 'Sync', status: 'ended', startedAt: new Date(Date.now() - 3600_000), endedAt: new Date(), paused: false, notesOn: true, pauses: [], optedOut: [], people: [], lines: [], sharedWith: [], reminders: [{ actionId: 'a1', ownerUserId: String(p.owner), owner: 'Owner', due: day, at: remindAt }], memoryOff: [], memoryOn: [], unremembered: [] });
  const memFromMeeting = await seed.put(m.Memory, { userId: p.owner, meetingId: meeting, sessionId: meetingSession, kind: 'decision', text: 'Ship Friday', key: 'd1', source: 'auto', forgotten: false, about: [], meetingName: 'Sync' });
  const note = await seed.put(m.Memory, { userId: p.owner, kind: 'note', text: 'Call Ana', source: 'manual', forgotten: false, about: [] });
  await m.reminderQ.scheduleMeetingReminder(String(meeting), { actionId: 'a1', at: remindAt });
  return { ...p, show, take, showPost, post, published, session, showSession, showToken, meeting, memFromMeeting, note };
}

async function listed(m: M, user: Id, kind: string, itemId: Id): Promise<boolean> {
  return (await m.list.listTrash(String(user))).items.some((i) => i.kind === kind && i.id === String(itemId));
}

async function showStep(m: M, w: World): Promise<void> {
  const del = await call(m.project.deleteProject, w.editor, { id: String(w.show) });
  check(del.status === 200 && (del.body.trashed as { kind?: string } | undefined)?.kind === 'show', 'show: an editor deletes it to the Trash', del);
  check(!(await m.Project.findById(w.show)) && !(await m.Project.find({ workspaceId: w.ws })).length && Boolean(await raw(m.Project, w.show)), 'show: hidden from every read, row kept');
  check(await m.links.trashedAny(w.take), 'show: its takes are closed to public links');
  const held = await raw(m.SocialPost, w.showPost);
  check(held?.hold === 'trash' && held?.status === 'waiting', 'show: its scheduled post is held', held);
  check(await listed(m, w.editor, 'show', w.show) && !(await listed(m, w.viewer, 'show', w.show)), 'show: in the Trash for editors, not for viewers');
  check((await call(m.trash.restoreItem, w.outsider, { kind: 'show', id: String(w.show) })).status === 404, 'show: an outsider cannot restore (404)');
  check((await call(m.trash.restoreItem, w.viewer, { kind: 'show', id: String(w.show) })).status === 403, 'show: a viewer cannot restore (403)');
  const back = await call(m.trash.restoreItem, w.editor, { kind: 'show', id: String(w.show) });
  const released = await raw(m.SocialPost, w.showPost);
  check(back.status === 200 && Boolean(await m.Project.findById(w.show)) && !(await m.links.trashedAny(w.take)), 'show: restored, back everywhere', back);
  check(released?.status === 'scheduled' && !released?.hold, 'show: its post is on its way again', released);
}

/** Owner decision 2026-12-20: a booking whose show is in the Trash must not run. */
async function showSessionsStep(m: M, w: World): Promise<void> {
  await call(m.project.deleteProject, w.owner, { id: String(w.show) });
  const paused = await raw(m.Session, w.showSession);
  check(!(await m.Session.findById(w.showSession)) && paused?.trashedWith?.equals(w.show), 'show sessions: its upcoming booking is paused and hidden', paused);
  check(!(await m.Session.find({ userId: w.owner })).some((s) => String(s._id) === String(w.showSession)), 'show sessions: gone from the host’s Schedule');
  check(!(await listed(m, w.owner, 'session', w.showSession)), 'show sessions: not listed on its own in the Trash');
  const join = await call(m.session.joinByToken, w.owner, { token: w.showToken });
  check(join.status === 410 && join.body.code === 'removed' && /removed this show/.test(String(join.body.message)), 'show sessions: the join link says the show was removed', join);
  const enter = await call(m.entry.enterSession, w.owner, { token: w.showToken }, { name: 'Guest' });
  check(enter.status === 410 && enter.body.code === 'removed', 'show sessions: nobody can enter it', enter);
  await m.reminders.sendDueReminders().catch(() => 0);
  check(!(await raw(m.Session, w.showSession))?.remindersSent?.day, 'show sessions: no reminder while paused');
  check((await call(m.trash.restoreItem, w.owner, { kind: 'session', id: String(w.showSession) })).status === 409, 'show sessions: it cannot be restored without its show');
  check((await call(m.trash.restoreItem, w.owner, { kind: 'show', id: String(w.show) })).status === 200, 'show sessions: the show is restored');
  const back = await raw(m.Session, w.showSession);
  check(Boolean(await m.Session.findById(w.showSession)) && !back?.trashedWith && back?.status === 'scheduled', 'show sessions: the booking is back as it was', back);
  await m.reminders.sendDueReminders().catch(() => 0);
  check(Boolean((await raw(m.Session, w.showSession))?.remindersSent?.day), 'show sessions: its reminders go again after restore');
  // The tick also reached the other booking; sessionStep starts it fresh.
  await m.Session.collection.updateOne({ _id: w.session }, { $unset: { remindersSent: '' } });
}

function outboxTo(address: string): Array<{ icalEvent?: { method?: string } }> {
  const dir = process.env.EMAIL_OUTBOX_DIR ?? '';
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { to?: unknown; icalEvent?: { method?: string } })
    .filter((e) => JSON.stringify(e.to ?? '').includes(address));
}

async function sessionStep(m: M, w: World): Promise<void> {
  check((await call(m.session.deleteSession, w.editor, { id: String(w.session) })).status === 403, 'session: only the host deletes it');
  const del = await call(m.session.deleteSession, w.owner, { id: String(w.session) });
  check(del.status === 200 && !(await m.Session.findById(w.session)), 'session: the host deletes it to the Trash, hidden', del);
  await m.reminders.sendDueReminders().catch(() => 0);
  check(!(await raw(m.Session, w.session))?.remindersSent?.day, 'session: the reminder tick skips it while in the Trash');
  check(await listed(m, w.owner, 'session', w.session) && !(await listed(m, w.editor, 'session', w.session)), 'session: in the host’s Trash only');
  check((await call(m.trash.restoreItem, w.editor, { kind: 'session', id: String(w.session) })).status === 404, 'session: another member cannot restore it');
  check((await call(m.trash.restoreItem, w.owner, { kind: 'session', id: String(w.session) })).status === 200 && Boolean(await m.Session.findById(w.session)), 'session: the host restores it');
  await m.reminders.sendDueReminders().catch(() => 0);
  check(Boolean((await raw(m.Session, w.session))?.remindersSent?.day), 'session: the reminder tick picks it up again after restore');
  await m.Session.updateOne({ _id: w.session }, { $set: { status: 'active' } });
  check((await call(m.session.deleteSession, w.owner, { id: String(w.session) })).status === 409, 'session: a live session cannot be deleted');
  await m.Session.updateOne({ _id: w.session }, { $set: { status: 'scheduled' } });
}

async function jobOf(m: M, postId: Id) {
  const row = await raw(m.SocialPost, postId);
  return m.publishQ.socialPublishQueue.getJob(`social-${String(postId)}-${String(row?.jobSeq)}`);
}

async function postStep(m: M, w: World): Promise<void> {
  await m.publishQ.enqueuePost(String(w.post), 3 * DAY);
  check(Boolean(await jobOf(m, w.post)), 'post: queued before the delete');
  const del = await call(m.social.deletePost, w.editor, { id: String(w.post) });
  check(del.status === 200 && del.body.result === 'trashed', 'post: a scheduled post goes to the Trash', del);
  check(!(await jobOf(m, w.post)) && !(await m.posts.listPosts(String(w.editor), {})).some((p) => p.id === String(w.post)), 'post: its queue turn is dropped and it leaves Publish');
  check((await raw(m.SocialPost, w.post))?.status === 'scheduled', 'post: its status is kept for the restore');
  const pub = await call(m.social.deletePost, w.editor, { id: String(w.published) });
  check(pub.body.result === 'removed' && !(await raw(m.SocialPost, w.published)), 'post: a published one is only removed from the list, never trashed');
  check((await call(m.trash.restoreItem, w.viewer, { kind: 'post', id: String(w.post) })).status === 403, 'post: a viewer cannot restore');
  check((await call(m.trash.restoreItem, w.editor, { kind: 'post', id: String(w.post) })).status === 200, 'post: an editor restores it');
  const job = await jobOf(m, w.post);
  check(Boolean(job) && (await m.posts.listPosts(String(w.editor), {})).some((p) => p.id === String(w.post)), 'post: back in Publish with a new queue turn');
}

async function meetingStep(m: M, w: World): Promise<void> {
  const jobId = m.reminderId(String(w.meeting), { actionId: 'a1', at: (await raw(m.Meeting, w.meeting))!.reminders[0].at });
  check(Boolean(await m.reminderQ.meetingReminderQueue.getJob(jobId)), 'meeting: reminder job queued before the delete');
  const del = await call(m.meeting.deleteMeeting, w.owner, { id: String(w.meeting) });
  check(del.status === 200 && !(await m.Meeting.findById(w.meeting)), 'meeting: the host deletes it to the Trash, hidden', del);
  check(!(await m.Memory.find({ userId: w.owner })).some((r) => String(r._id) === String(w.memFromMeeting)) && (await raw(m.Memory, w.memFromMeeting))?.trashedWith?.equals(w.meeting), 'meeting: its memory goes with it');
  check(!(await m.reminderQ.meetingReminderQueue.getJob(jobId)), 'meeting: its reminder job is removed');
  check(!(await listed(m, w.owner, 'memory', w.memFromMeeting)) && await listed(m, w.owner, 'meeting', w.meeting), 'meeting: listed once, its memory not on its own');
  check((await call(m.trash.restoreItem, w.editor, { kind: 'meeting', id: String(w.meeting) })).status === 404, 'meeting: only the host restores');
  check((await call(m.trash.restoreItem, w.owner, { kind: 'meeting', id: String(w.meeting) })).status === 200 && Boolean(await m.Meeting.findById(w.meeting)), 'meeting: the host restores it');
  check((await m.Memory.find({ userId: w.owner })).some((r) => String(r._id) === String(w.memFromMeeting)), 'meeting: its memory is back');
  check(Boolean(await m.reminderQ.meetingReminderQueue.getJob(jobId)), 'meeting: its reminder job is back');
  await m.Meeting.updateOne({ _id: w.meeting }, { $set: { status: 'live' } });
  check((await call(m.meeting.deleteMeeting, w.owner, { id: String(w.meeting) })).status === 409, 'meeting: a live meeting cannot be deleted');
  await m.Meeting.updateOne({ _id: w.meeting }, { $set: { status: 'ended' } });
}

async function memoryStep(m: M, w: World): Promise<void> {
  const del = await call(m.memory.deleteMemoryItem, w.owner, { itemId: String(w.note) });
  check(del.status === 200 && !(await m.Memory.findById(w.note)), 'memory: forgetting moves it to the Trash, hidden', del);
  check((await call(m.memory.deleteMemoryItem, w.editor, { itemId: String(w.memFromMeeting) })).status === 404, 'memory: nobody else can forget it');
  check((await call(m.trash.restoreItem, w.editor, { kind: 'memory', id: String(w.note) })).status === 404, 'memory: nobody else can restore it');
  check((await call(m.trash.restoreItem, w.owner, { kind: 'memory', id: String(w.note) })).status === 200 && Boolean(await m.Memory.findById(w.note)), 'memory: its owner restores it');
  await call(m.memory.deleteMemoryItem, w.owner, { itemId: String(w.memFromMeeting) });
  check((await call(m.trash.purgeItem, w.owner, { kind: 'memory', id: String(w.memFromMeeting) })).status === 200, 'memory: delete forever');
  const kept = await raw(m.Memory, w.memFromMeeting);
  check(kept?.forgotten === true && kept?.text === '' && kept?.key === 'd1' && !kept?.deletedAt, 'memory: a meeting item keeps only its key after delete forever', kept);
}

async function expiryStep(m: M, w: World, now: number): Promise<void> {
  await call(m.project.deleteProject, w.owner, { id: String(w.show) });
  await call(m.session.deleteSession, w.owner, { id: String(w.session) });
  await call(m.social.deletePost, w.owner, { id: String(w.post) });
  await call(m.meeting.deleteMeeting, w.owner, { id: String(w.meeting) });
  await call(m.memory.deleteMemoryItem, w.owner, { itemId: String(w.note) });
  const early = await m.purge.purgeExpired(now + 29 * DAY);
  check(early.shows + early.sessions + early.posts + early.meetings + early.memory === 0 && Boolean(await raw(m.Project, w.show)), 'purge: nothing goes before 30 days', early);
  const due = await m.purge.purgeExpired(now + 31 * DAY);
  check(due.shows === 1 && due.sessions === 1 && due.posts === 1 && due.meetings === 1 && due.memory === 1 && due.failed === 0, 'purge: each kind deleted forever after 30 days', due);
  const gone = await Promise.all([raw(m.Project, w.show), raw(m.Recording, w.take), raw(m.Session, w.session), raw(m.SocialPost, w.post), raw(m.Meeting, w.meeting), raw(m.Memory, w.note), raw(m.Memory, w.memFromMeeting)]);
  check(gone.every((r) => !r), 'purge: show with its take, session, post, meeting with its memory, and the note are gone', gone.map(Boolean));
  const held = await raw(m.SocialPost, w.showPost);
  check(held?.status === 'cancelled', 'purge: the show’s post that never went out is cancelled', held?.status);
  const cancelled = await m.Session.findById(w.showSession).lean<{ status?: string; projectId?: unknown; deletedAt?: unknown }>();
  check(cancelled?.status === 'cancelled' && !cancelled.projectId && !cancelled.deletedAt, 'purge: the show’s paused booking is cancelled, kept as cancelled', cancelled);
  await new Promise((done) => setTimeout(done, 500));
  check(outboxTo('show-guest@cue.check').some((e) => e.icalEvent?.method === 'CANCEL'), 'purge: its guest gets the calendar cancellation');
}

async function main(): Promise<void> {
  await openCheckDb('soft-trash-db');
  stubR2();
  const seed = new Seeder();
  const m = await load();
  const now = Date.now();
  try {
    const w = await seedWorld(seed, m);
    await showStep(m, w);
    await showSessionsStep(m, w);
    await sessionStep(m, w);
    await postStep(m, w);
    await meetingStep(m, w);
    await memoryStep(m, w);
    await expiryStep(m, w, now);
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
