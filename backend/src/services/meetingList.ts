import mongoose from 'mongoose';
import Meeting from '../models/Meeting';
import { Recording } from '../models/Project';
import { NOT_TRASHED } from '../utils/trashRules';
import { listsMeeting } from '../utils/meetingRules';
import { canInProject } from './workspaceAccess';

/**
 * The Library's Meetings list (GET /api/meetings): meetings the caller hosted
 * or opened by a share link, newest first. A plain call (mtg-plain-call) is
 * listed only when it was recorded (utils/meetingRules.ts listsMeeting), and
 * its row opens the recording, the one thing it kept (Zoom's Recordings list
 * and Teams' recap both lead with the recording). `recordingKey` is the
 * session's Library page, only for someone who may open the show it is in.
 */

export interface MeetingListRow {
  id: string; name: string; status: 'live' | 'ended'; startedAt: Date; endedAt?: Date; shared: boolean;
  people: string[]; lines: number; durationSec: number; notes: boolean; recorded: boolean; recordingKey: string | null;
}

type Id = mongoose.Types.ObjectId;
const LIMIT = 200;

/** Sessions among `ids` with a recording not in the Trash, with the shows those recordings are in. */
async function recordedSessions(ids: Id[]): Promise<Map<string, Id[]>> {
  const out = new Map<string, Id[]>();
  if (!ids.length) return out;
  const recs = await Recording.find({ sessionId: { $in: ids }, ...NOT_TRASHED }).select('sessionId projectId').lean<Array<{ sessionId: Id; projectId: Id }>>();
  for (const r of recs) out.set(String(r.sessionId), [...(out.get(String(r.sessionId)) ?? []), r.projectId]);
  return out;
}

async function mayOpen(me: string, projects: Id[], cache: Map<string, boolean>): Promise<boolean> {
  for (const p of projects) {
    const key = String(p);
    if (!cache.has(key)) cache.set(key, await canInProject(me, p, 'view'));
    if (cache.get(key)) return true;
  }
  return false;
}

export async function listMeetingRows(me: string): Promise<MeetingListRow[]> {
  const mine = { $or: [{ userId: me }, { sharedWith: me }] };
  // The plain calls' sessions are looked up first, so unrecorded calls never take a place in the limit.
  const plain = await Meeting.find({ ...mine, notesOn: false }).select('sessionId').lean<Array<{ sessionId: Id }>>();
  const plainRecorded = [...(await recordedSessions(plain.map((m) => m.sessionId))).keys()].map((id) => new mongoose.Types.ObjectId(id));
  const rows = await Meeting.find({ ...mine, $and: [{ $or: [{ notesOn: { $ne: false } }, { sessionId: { $in: plainRecorded } }] }] })
    .sort({ startedAt: -1 }).limit(LIMIT)
    .select('userId sessionId name status startedAt endedAt people notesOn lines.endMs').lean();
  const recorded = await recordedSessions(rows.map((m) => m.sessionId as Id));
  const cache = new Map<string, boolean>();
  const out: MeetingListRow[] = [];
  for (const m of rows) {
    const projects = recorded.get(String(m.sessionId));
    if (!listsMeeting(m, Boolean(projects))) continue;
    out.push({
      id: String(m._id), name: m.name, status: m.status, startedAt: m.startedAt, endedAt: m.endedAt, shared: String(m.userId) !== me,
      people: m.people.map((p) => p.name), lines: m.lines.length,
      durationSec: m.endedAt ? Math.round((new Date(m.endedAt).getTime() - new Date(m.startedAt).getTime()) / 1000) : 0,
      notes: m.notesOn !== false, recorded: Boolean(projects),
      recordingKey: projects && (await mayOpen(me, projects, cache)) ? String(m.sessionId) : null,
    });
  }
  return out;
}
