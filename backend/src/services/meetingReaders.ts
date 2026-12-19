import mongoose from 'mongoose';
import Participant from '../models/Participant';
import Session from '../models/Session';
import Meeting from '../models/Meeting';
import { Project } from '../models/Project';
import { roleForDoc } from './workspaceAccess';
import type { OwnedDoc } from '../utils/workspaceRoles';
import { isGuestAccount } from './meetingPolicy';

/**
 * Who may read a saved meeting transcript (security review L15). Being on the
 * session now is not enough: someone added to a recurring meeting's session
 * later must not read what was said before they came.
 *
 * - the host who owns the meeting;
 * - the people who were in it: they spoke (`people`), opted out of being
 *   transcribed (`optedOut`), or had a seat in the room at some point between
 *   its start and its end;
 * - teammates who opened the host's share link (`sharedWith`);
 * - owners and admins of the workspace the meeting's show (or the host's
 *   personal space) belongs to.
 *
 * Never a join-link guest identity (tracker mtg-admin-privacy): a guest's
 * words are in the transcript, but the guest gets no page for it.
 */

export interface MeetingFacts {
  userId: unknown;
  sessionId: unknown;
  startedAt: Date;
  endedAt?: Date;
  people: Array<{ userId: string }>;
  optedOut?: string[];
  /** Teammates the host shared the meeting with by link. */
  sharedWith?: string[];
}

export interface Stay { joinedAt: Date; leftAt?: Date | null }

/** True when one stay in the room overlaps the meeting (a meeting still running ends now). */
export function overlaps(m: Pick<MeetingFacts, 'startedAt' | 'endedAt'>, stays: Stay[], now = Date.now()): boolean {
  const start = new Date(m.startedAt).getTime();
  const end = m.endedAt ? new Date(m.endedAt).getTime() : now;
  return stays.some((s) => new Date(s.joinedAt).getTime() <= end && (!s.leftAt || new Date(s.leftAt).getTime() >= start));
}

/** Whether the person was in the meeting by what the meeting itself recorded. */
export function inMeetingRecord(m: Pick<MeetingFacts, 'people' | 'optedOut'>, userId: string): boolean {
  return m.people.some((p) => String(p.userId) === userId) || (m.optedOut ?? []).includes(userId);
}

const isAdminRole = (role: string | null): boolean => role === 'owner' || role === 'admin';

async function homeOf(sessionId: unknown): Promise<OwnedDoc | null> {
  const s = await Session.findById(sessionId).select('userId projectId').lean<{ userId?: unknown; projectId?: unknown }>();
  if (!s) return null;
  if (s.projectId) {
    const show = await Project.findById(s.projectId).select('userId workspaceId').lean<OwnedDoc>();
    if (show) return show;
  }
  return { userId: s.userId };
}

/** Null when the person may not read it; otherwise whether they are its owner. `isGuest` is replaced only by checks that run without a database. */
export async function meetingReader(
  m: MeetingFacts, userId: string | undefined, isGuest: (id: string) => Promise<boolean> = isGuestAccount,
): Promise<{ owner: boolean } | null> {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return null;
  if (String(m.userId) === userId) return { owner: true };
  if (await isGuest(userId)) return null;
  if (inMeetingRecord(m, userId) || (m.sharedWith ?? []).includes(userId)) return { owner: false };
  const stays = await Participant.find({ sessionId: m.sessionId, userId }).select('joinedAt leftAt').lean<Stay[]>();
  if (overlaps(m, stays)) return { owner: false };
  return isAdminRole(await roleForDoc(userId, await homeOf(m.sessionId))) ? { owner: false } : null;
}

/**
 * The Mongo filter for meetings a person may search across: the ones they host,
 * were in, or were shared on. Workspace admins read single meetings
 * (meetingReader) but are not searched across, so a search never sweeps a
 * whole team's meetings.
 */
export function searchableMeetingsFilter(userId: string): Record<string, unknown> {
  return { $or: [{ userId: new mongoose.Types.ObjectId(userId) }, { sharedWith: userId }, { 'people.userId': userId }, { optedOut: userId }] };
}

/**
 * The meeting's crew: the host and the session's co-hosts (producers). They
 * read every breakout room everywhere: the meeting page, notes, agent items and
 * memory (owner decision 2026-12-18; utils/meetingRoomLines.ts). Everyone else
 * reads the main room and the rooms they were in.
 */
export async function isMeetingCrew(m: { userId: unknown; sessionId: unknown; crew?: string[] | null }, userId: string | undefined): Promise<boolean> {
  if (!userId) return false;
  if (String(m.userId) === userId) return true;
  // Saved while the meeting ran (saveMeetingCrew): who was a co-host then, whatever their seat is now.
  if (Array.isArray(m.crew)) return m.crew.includes(userId);
  // Meetings from before the list was kept: the session's co-hosts now.
  if (!mongoose.Types.ObjectId.isValid(userId)) return false;
  return Boolean(await Session.exists({ _id: m.sessionId, crew: { $elemMatch: { userId, role: 'producer' } } }));
}

/**
 * Adds the session's co-hosts right now to the meeting's saved crew. Called when breakout rooms open
 * (a meeting that never ends cleanly still has a list) and when the meeting ends; someone who was a
 * co-host at either moment stays crew for this meeting.
 */
export async function saveMeetingCrew(meetingFilter: Record<string, unknown>, sessionId: string): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
  const s = await Session.findById(sessionId).select('crew').lean<{ crew?: Array<{ userId: unknown; role: string }> }>();
  const producers = (s?.crew ?? []).filter((c) => c.role === 'producer').map((c) => String(c.userId));
  await Meeting.updateOne(meetingFilter, { $addToSet: { crew: { $each: producers } } });
}
