import mongoose from 'mongoose';
import Meeting from '../models/Meeting';
import MeetingMemory, { type IMeetingMemory } from '../models/MeetingMemory';
import Participant from '../models/Participant';
import type { ISession } from '../models/Session';
import User from '../models/User';
import { namedIn, seriesKey, type MemoryPerson } from '../utils/meetingMemory';
import { composeBrief, type Brief, type BriefRow } from '../utils/meetingMemoryBrief';
import { memoryEnabled, syncMeetingMemory } from './meetingMemory';
import { setActionDone } from './meetingNotesStore';
import { meetingReader } from './meetingReaders';
import { syncReminders } from './meetingReminders';

/**
 * The owner's side of meeting memory (controllers/meetingMemoryController.ts):
 * see everything kept, write a note, edit or forget one thing, forget
 * everything, turn memory off, and the "last time" brief for a meeting about
 * to start or running. Every query is by the caller's own id: nobody else's
 * memory is ever read here.
 */

export const MEMORY_LIST_MAX = 1000;

export interface MemoryView {
  id: string; kind: IMeetingMemory['kind']; text: string; about: MemoryPerson[]; source: IMeetingMemory['source'];
  meetingId?: string; meetingName?: string; meetingAt?: string; lineId?: string; startMs?: number;
  owner?: string; ownerUserId?: string; due?: string; done?: boolean; updatedAt: string;
}

type Lean = Omit<IMeetingMemory, keyof mongoose.Document> & { _id: unknown };

export function viewOf(r: Lean): MemoryView {
  return {
    id: String(r._id), kind: r.kind, text: r.text, about: r.about ?? [], source: r.source,
    meetingId: r.meetingId ? String(r.meetingId) : undefined, meetingName: r.meetingName,
    meetingAt: r.meetingAt ? new Date(r.meetingAt).toISOString() : undefined, lineId: r.lineId, startMs: r.startMs,
    owner: r.owner, ownerUserId: r.ownerUserId, due: r.due, done: r.done, updatedAt: new Date(r.updatedAt).toISOString(),
  };
}

const oid = (id: string) => new mongoose.Types.ObjectId(id);

export async function listMemory(userId: string): Promise<MemoryView[]> {
  const rows = await MeetingMemory.find({ userId: oid(userId), forgotten: false })
    .sort({ meetingAt: -1, createdAt: -1 }).limit(MEMORY_LIST_MAX).lean<Lean[]>();
  return rows.map(viewOf);
}

/** The people anywhere in the person's memory, for naming them in a hand-written note. */
async function knownPeople(userId: string): Promise<MemoryPerson[]> {
  const rows = await MeetingMemory.find({ userId: oid(userId), forgotten: false, 'about.0': { $exists: true } })
    .select('about').sort({ meetingAt: -1 }).limit(300).lean<Array<{ about: MemoryPerson[] }>>();
  const out: MemoryPerson[] = [];
  for (const p of rows.flatMap((r) => r.about)) if (p.userId && !out.some((o) => o.userId === p.userId)) out.push(p);
  return out;
}

export async function addNote(userId: string, text: string): Promise<MemoryView> {
  const about = namedIn(text, await knownPeople(userId));
  const row = await MeetingMemory.create({ userId: oid(userId), kind: 'note', text, about, source: 'manual' });
  return viewOf(row.toObject() as Lean);
}

async function ownRow(userId: string, id: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  return MeetingMemory.findOne({ _id: id, userId: oid(userId), forgotten: false });
}

/** Ticks the item in the meeting too when the person may still read it, so notes and memory agree. */
async function tickInMeeting(userId: string, row: IMeetingMemory, done: boolean): Promise<void> {
  if (!row.meetingId || !row.key?.startsWith('a:')) return;
  const m = await Meeting.findById(row.meetingId);
  if (!m || !(await meetingReader(m, userId))) return;
  if (!(await setActionDone(m, row.key.slice(2), done))) return;
  await syncReminders(m._id);
  await syncMeetingMemory(String(m._id));
}

export interface MemoryEdit { text?: string; done?: boolean }

/** Null when the row is not the caller's. Edited words stay theirs when the meeting changes. */
export async function editItem(userId: string, id: string, edit: MemoryEdit): Promise<MemoryView | null> {
  const row = await ownRow(userId, id);
  if (!row) return null;
  if (edit.text !== undefined && edit.text !== row.text) {
    row.text = edit.text;
    if (row.source !== 'manual') row.source = 'edited';
    if (row.kind === 'note') row.about = namedIn(edit.text, await knownPeople(userId));
  }
  if (edit.done !== undefined && row.kind === 'commitment') {
    row.done = edit.done;
    await row.save();
    await tickInMeeting(userId, row, edit.done);
  } else {
    await row.save();
  }
  const fresh = await MeetingMemory.findById(row._id).lean<Lean>();
  return fresh ? viewOf(fresh) : null;
}

/** Forgets one thing. A row from a meeting keeps only its key (no words), so rebuilding the meeting does not bring it back. */
export async function forgetItem(userId: string, id: string): Promise<boolean> {
  const row = await ownRow(userId, id);
  if (!row) return false;
  if (row.meetingId && row.key) {
    await MeetingMemory.updateOne({ _id: row._id }, {
      $set: { forgotten: true, text: '', about: [] },
      $unset: { owner: 1, ownerUserId: 1, due: 1, done: 1, lineId: 1, startMs: 1, meetingName: 1, series: 1 },
    });
  } else {
    await MeetingMemory.deleteOne({ _id: row._id });
  }
  return true;
}

/** Forgets everything: every row goes, and each meeting it came from is marked "don't remember" for this person. */
export async function forgetAll(userId: string): Promise<number> {
  const meetingIds = await MeetingMemory.distinct('meetingId', { userId: oid(userId) });
  if (meetingIds.length) await Meeting.updateMany({ _id: { $in: meetingIds } }, { $addToSet: { memoryOff: userId }, $pull: { memoryOn: userId } });
  const r = await MeetingMemory.deleteMany({ userId: oid(userId) });
  return r.deletedCount ?? 0;
}

/** Off: no new meeting is remembered and the brief stays empty; what is kept stays until forgotten. */
export async function setMemoryOn(userId: string, on: boolean): Promise<void> {
  await User.updateOne({ _id: oid(userId) }, on ? { $unset: { meetingMemoryOff: 1 } } : { $set: { meetingMemoryOff: true } });
}

/** The other people of a session: everyone who has been in the room, the live meeting's speakers, and invitees with an account. */
async function sessionPeople(session: ISession, userId: string, meetingPeople: ReadonlyArray<{ userId: string; name: string }>) {
  const stays = await Participant.find({ sessionId: session._id, userId: { $exists: true } }).select('userId').lean<Array<{ userId?: unknown }>>();
  const emails = (session.invitees ?? []).map((i) => i.email).slice(0, 200);
  const invited = emails.length ? await User.find({ email: { $in: emails } }).select('_id').lean<Array<{ _id: unknown }>>() : [];
  const ids = [...new Set([String(session.userId), ...stays.map((s) => String(s.userId)), ...invited.map((u) => String(u._id)), ...meetingPeople.map((p) => p.userId)])]
    .filter((id) => id !== userId && mongoose.Types.ObjectId.isValid(id));
  const users = await User.find({ _id: { $in: ids }, provider: { $ne: 'guest' } }).select('name email').lean<Array<{ _id: unknown; name?: string; email?: string }>>();
  return users.map((u) => ({ userId: String(u._id), name: meetingPeople.find((p) => p.userId === String(u._id))?.name || u.name || u.email || 'Someone' }));
}

/** The caller's private "last time" for a meeting session; null when their memory is off. */
export async function briefFor(userId: string, session: ISession, live?: { _id: unknown; people: Array<{ userId: string; name: string }> }): Promise<Brief | null> {
  if (!(await memoryEnabled(userId))) return null;
  const people = await sessionPeople(session, userId, live?.people ?? []);
  const series = seriesKey(session.name, session.projectId);
  const ids = people.map((p) => p.userId);
  const rows = await MeetingMemory.find({
    userId: oid(userId), forgotten: false,
    $or: [{ 'about.userId': { $in: ids } }, { ownerUserId: { $in: ids } }, { series }, { sessionId: session._id }],
  }).sort({ meetingAt: -1 }).limit(400).lean<Lean[]>();
  const briefRows: BriefRow[] = rows.map((r) => ({ ...viewOf(r), meetingAt: r.meetingAt, sessionId: r.sessionId ? String(r.sessionId) : undefined, series: r.series }));
  return composeBrief({ ownerId: userId, rows: briefRows, people, series, sessionId: String(session._id), exceptMeetingId: live ? String(live._id) : undefined });
}
