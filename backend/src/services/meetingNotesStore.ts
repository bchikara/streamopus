import crypto from 'crypto';
import mongoose from 'mongoose';
import Meeting, { type IMeeting, type IMeetingNotes } from '../models/Meeting';
import User from '../models/User';
import { keepDone, writeNotes, type WrittenNotes } from '../utils/meetingNotes';
import { withRooms } from '../utils/meetingNotesRooms';
import { hidesAny, itemsFor, mayRead } from '../utils/meetingRoomLines';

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
 * The notes as one reader may see them. The crew see them whole. Anyone else
 * loses the items that came from breakout rooms they were not in, and when
 * such rooms exist, a summary read by rules from the lines they may read
 * (the stored summary covers every room).
 */
export function notesForReader(notes: IMeetingNotes, m: Pick<MeetingDoc, 'lines' | 'people' | 'startedAt'>, userId: string, crew: boolean): IMeetingNotes {
  if (!hidesAny(m.lines, userId, crew)) return notes;
  const visible = m.lines.filter((l) => mayRead(l, userId, false));
  const summary = withRooms(writeNotes(visible, m.people, new Date(m.startedAt)), visible, { summary: true }).summary;
  return { ...notes, summary, decisions: itemsFor(notes.decisions, m.lines, userId, false), actions: itemsFor(notes.actions, m.lines, userId, false) };
}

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
