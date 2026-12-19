import crypto from 'crypto';
import mongoose from 'mongoose';
import Meeting, { type IMeeting, type IMeetingNotes } from '../models/Meeting';
import User from '../models/User';
import { keepDone, writeNotes, type WrittenNotes } from '../utils/meetingNotes';
import { withRooms } from '../utils/meetingNotesRooms';
import { hidesAny, mayRead } from '../utils/meetingRoomLines';

/**
 * Where a meeting's notes and share link are kept (controllers/
 * meetingNotesController.ts). Until someone edits, ticks or rewrites them, the
 * notes are read from the transcript on every open (so a meeting still
 * running keeps up); the first change stores them on the meeting.
 */

export type MeetingDoc = Pick<IMeeting, '_id' | 'lines' | 'people' | 'startedAt' | 'notes'>;

export interface NotesView { notes: IMeetingNotes; saved: boolean }

export function autoNotes(m: MeetingDoc, now = new Date()): IMeetingNotes {
  const written = withRooms(writeNotes(m.lines, m.people, new Date(m.startedAt)), m.lines, { summary: true });
  return { ...written, source: 'auto', writtenAt: now };
}

export function notesOf(m: MeetingDoc): NotesView {
  return m.notes?.writtenAt ? { notes: m.notes, saved: true } : { notes: autoNotes(m), saved: false };
}

/**
 * The notes as one reader may see them (security review 2026-12-18, fail
 * closed). The crew see them whole. When some breakout room's lines are
 * hidden from this reader, the stored notes are not shown at all: an AI or
 * hand-written summary or item may draw on any room whatever line it cites.
 * They get notes read by rules from only the lines they may read (main room
 * and their own rooms; each rule item comes from exactly one such line), with
 * the ticks on items still there. With no rooms hidden, nothing changes.
 * The rest of the notes' uses follow the same rule: the follow-up email
 * (everyoneNotes), agent actions (connectors/agentState.ts notesIn) and memory.
 */
export function notesForReader(notes: IMeetingNotes, m: Pick<MeetingDoc, 'lines' | 'people' | 'startedAt'>, userId: string, crew: boolean): IMeetingNotes {
  if (!hidesAny(m.lines, userId, crew)) return notes;
  return notesFromLines(notes, m.lines.filter((l) => mayRead(l, userId, false)), m);
}

/** Notes read by rules from exactly these lines (already cut to what one reader may see), keeping the ticks of `notes`. */
export function notesFromLines(notes: IMeetingNotes, lines: MeetingDoc['lines'], m: Pick<MeetingDoc, 'people' | 'startedAt'>): IMeetingNotes {
  const written = withRooms(writeNotes(lines, m.people, new Date(m.startedAt)), lines, { summary: true });
  return {
    summary: written.summary, decisions: written.decisions, actions: keepDone(written.actions, notes.actions),
    source: 'auto', writtenAt: notes.writtenAt ?? new Date(m.startedAt),
  };
}

/** The notes everyone who was in the meeting may read: the main room's lines only, when rooms were used (the follow-up email goes to all). */
export function everyoneNotes(m: MeetingDoc): IMeetingNotes {
  return notesForReader(notesOf(m).notes, m, '', false);
}

/** Can this reader tick items? Not when they see notes rebuilt from their own lines (the ids are not the stored ones). */
export const mayTick = (m: Pick<MeetingDoc, 'lines'>, userId: string, crew: boolean): boolean => !hidesAny(m.lines, userId, crew);

/** Stores written notes, keeping the ticks of items that are still there. */
export async function storeNotes(m: MeetingDoc, raw: WrittenNotes, source: IMeetingNotes['source']): Promise<IMeetingNotes> {
  // Which breakout room each item came from; written notes also name the rooms in the summary, edited ones keep the owner's words.
  const written = withRooms(raw, m.lines, { summary: source !== 'edited' });
  const prev = m.notes?.actions;
  const now = new Date();
  const notes: IMeetingNotes = {
    summary: written.summary, decisions: written.decisions,
    actions: source === 'edited' ? written.actions : keepDone(written.actions, prev),
    source,
    writtenAt: source === 'edited' ? (m.notes?.writtenAt ?? now) : now,
    ...(source === 'edited' ? { editedAt: now } : {}),
  };
  await Meeting.updateOne({ _id: m._id }, { $set: { notes } });
  return notes;
}

/**
 * Ticks or unticks one action item. Stores the notes read from the
 * transcript first when none are stored yet (only if still none, so two
 * people ticking at once both land). Null when there is no such item.
 */
export async function setActionDone(m: MeetingDoc, actionId: string, done: boolean): Promise<IMeetingNotes | null> {
  if (!m.notes?.writtenAt) {
    await Meeting.updateOne({ _id: m._id, 'notes.writtenAt': { $exists: false } }, { $set: { notes: autoNotes(m) } });
  }
  const r = await Meeting.findOneAndUpdate(
    { _id: m._id, 'notes.actions.id': actionId },
    { $set: { 'notes.actions.$.done': done } },
    { new: true, projection: { notes: 1 } },
  ).lean<{ notes?: IMeetingNotes }>();
  return r?.notes ?? null;
}

export interface ShareView { link: string | null; people: Array<{ userId: string; name: string }> }

export const sharePath = (meetingId: string, token: string): string => `/dashboard/library/meeting/${meetingId}?share=${token}`;

export async function shareViewOf(m: Pick<IMeeting, '_id' | 'shareToken' | 'sharedWith'>): Promise<ShareView> {
  const ids = (m.sharedWith ?? []).filter((id) => mongoose.Types.ObjectId.isValid(id));
  const users = ids.length ? await User.find({ _id: { $in: ids } }).select('name email').lean<Array<{ _id: unknown; name?: string; email?: string }>>() : [];
  const people = ids.map((id) => {
    const u = users.find((x) => String(x._id) === id);
    return { userId: id, name: u?.name || u?.email || 'Someone' };
  });
  return { link: m.shareToken ? sharePath(String(m._id), m.shareToken) : null, people };
}

/** Turns the link on (keeping one that is on) and returns its token. */
export async function ensureShareToken(m: Pick<IMeeting, '_id' | 'shareToken'>): Promise<string> {
  if (m.shareToken) return m.shareToken;
  const token = crypto.randomBytes(18).toString('base64url');
  await Meeting.updateOne({ _id: m._id, shareToken: { $exists: false } }, { $set: { shareToken: token } });
  const fresh = await Meeting.findById(m._id).select('shareToken').lean<{ shareToken?: string }>();
  return fresh?.shareToken ?? token;
}

export function tokenMatches(stored: string | undefined, given: string): boolean {
  if (!stored || stored.length !== given.length) return false;
  return crypto.timingSafeEqual(Buffer.from(stored), Buffer.from(given));
}

/** At most this many teammates per meeting by link. */
export const MAX_SHARED = 100;
