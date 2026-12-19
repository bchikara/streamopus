import mongoose from 'mongoose';
import Meeting from '../models/Meeting';
import { searchableMeetingsFilter } from './meetingReaders';
import { prefilterPattern, queryTerms, searchMeetings, type MeetingHits, type SearchMeeting } from '../utils/meetingSearch';
import { mayRead } from '../utils/meetingRoomLines';
import type { AskMoment } from './meetingNotesAi';

/**
 * The search behind "ask across meetings" (controllers/meetingSearchController.ts)
 * and the live assistant's look at past meetings (services/meetingAssistant.ts):
 * only meetings the person hosts, was in, or was shared on.
 */

/** Meetings read per search (newest first), after Mongo's first pass on the words. */
const SCAN_MEETINGS = 300;

export async function findHits(userId: string, q: string, exceptMeetingId?: string): Promise<MeetingHits[]> {
  const terms = queryTerms(q);
  if (!terms.length || !mongoose.Types.ObjectId.isValid(userId)) return [];
  const rx = { $regex: prefilterPattern(terms), $options: 'i' };
  const not = exceptMeetingId && mongoose.Types.ObjectId.isValid(exceptMeetingId) ? [{ _id: { $ne: new mongoose.Types.ObjectId(exceptMeetingId) } }] : [];
  const rows = await Meeting.find({ $and: [searchableMeetingsFilter(userId), { $or: [{ 'lines.text': rx }, { name: rx }, { 'lines.name': rx }] }, ...not] })
    .sort({ startedAt: -1 }).limit(SCAN_MEETINGS)
    .select('userId name startedAt lines.id lines.name lines.startMs lines.text lines.roomId lines.audience')
    .lean<Array<{ _id: unknown; userId: unknown; name: string; startedAt: Date; lines: Array<SearchMeeting['lines'][number] & { roomId?: string; audience?: string[] }> }>>();
  // A breakout room's words are found only by the people in that room and the host (utils/meetingRoomLines.ts).
  return searchMeetings(rows.map((r) => ({ id: String(r._id), name: r.name, startedAt: r.startedAt, lines: r.lines.filter((l) => mayRead(l, userId, String(r.userId) === userId)) })), q);
}

export function momentsOf(results: ReadonlyArray<MeetingHits>): AskMoment[] {
  const out: AskMoment[] = [];
  for (const r of results) {
    for (const h of r.hits) {
      out.push({ ref: `m${out.length}`, meetingId: r.meetingId, meeting: r.name, when: new Date(r.startedAt), lineId: h.lineId, startMs: h.startMs, speaker: h.speaker, text: h.text });
    }
  }
  return out;
}
