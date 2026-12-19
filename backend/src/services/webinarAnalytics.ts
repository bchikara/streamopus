import mongoose from 'mongoose';
import { ISession } from '../models/Session';
import { IWebinar } from '../models/Webinar';
import Registrant, { IRegistrant } from '../models/Registrant';
import AudienceMessage from '../models/AudienceMessage';
import { StreamRun } from '../models/Usage';
import { ViewerStats } from '../models/ViewerStats';
import { loadInteract } from './interactStore';
import { slotOf } from './webinarService';
import { csvCell } from './webinarIcs';
import { attendeeKey } from '../utils/audienceRules';
import { hasAccess } from '../utils/payments/ticketRules';
import { CUE_WATCH } from '../utils/viewerStats';
import {
  interactCounts, peakFromStretches, rowsOf, summaryOf, SCORE, SCORE_EXPLAINED,
  type AttendeeFacts, type AttendeeRow, type Summary,
} from '../utils/attendeeAnalytics';

/**
 * Reads one webinar's attendee analytics for its host (owner only, checked by
 * the controller): registrants with their watch times and join/leave times
 * (Registrant.watch, from the watch page's heartbeats), chat lines
 * (AudienceMessage), questions, upvotes and poll votes (the session's polls
 * and Q&A, by attendee key) and raised hands (Registrant.audience.hands); the
 * peak from the stream's viewer recap, else from join and leave times. Nothing
 * is stored here: every number is computed from rows that are already deleted
 * with the registrant, the webinar or the account.
 */

type RegLean = Pick<IRegistrant, 'name' | 'email' | 'createdAt' | 'watch' | 'audience' | 'payment' | 'answers'> & { _id: mongoose.Types.ObjectId };

const ms = (d: Date | null | undefined): number | null => (d ? new Date(d).getTime() : null);

/** How long the show ran live (all its streams), else the booked length. */
async function showSecOf(session: ISession, now: number): Promise<number> {
  const runs = await StreamRun.find({ sessionId: String(session._id) }).select('startedAt endedAt').lean<Array<{ startedAt: Date; endedAt?: Date }>>();
  const ran = runs.reduce((s, r) => s + Math.max(0, (r.endedAt ? new Date(r.endedAt).getTime() : now) - new Date(r.startedAt).getTime()), 0);
  const slot = slotOf(session);
  return Math.round((ran > 0 ? ran : Math.max(0, slot.end - slot.start)) / 1000);
}

/** The watch page's own peak from the viewer recap of each stream (ana-live-viewers). */
async function recapPeak(sessionId: string): Promise<{ peak: number; at: number | null }> {
  const rows = await ViewerStats.find({ sessionId }).select('dests readings').lean<Array<{ dests?: Array<{ key: string; summary?: { peak?: number; peakAt?: number } }>; readings?: Array<{ d: string; at: number; n: number }> }>>();
  let best = { peak: 0, at: null as number | null };
  for (const r of rows) {
    for (const d of r.dests ?? []) if (d.key === CUE_WATCH && (d.summary?.peak ?? 0) > best.peak) best = { peak: d.summary?.peak ?? 0, at: d.summary?.peakAt ?? null };
    for (const x of r.readings ?? []) if (x.d === CUE_WATCH && x.n > best.peak) best = { peak: x.n, at: x.at };
  }
  return best;
}

async function chatCounts(webinarId: mongoose.Types.ObjectId): Promise<Map<string, number>> {
  const rows = await AudienceMessage.aggregate<{ _id: mongoose.Types.ObjectId; n: number }>([
    { $match: { webinarId } }, { $group: { _id: '$registrantId', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

/** `fields`: the host's registration questions, so the table and CSV show each registrant's answers (tracker web-branded-pages-crm). */
export interface WebinarAnalytics { summary: Summary; rows: AttendeeRow[]; scoreExplained: string; score: typeof SCORE; fields: Array<{ id: string; label: string }> }

export async function webinarAnalytics(w: IWebinar, session: ISession, now = Date.now()): Promise<WebinarAnalytics> {
  const sessionId = String(session._id);
  const [regs, chat, interact, showSec, recap] = await Promise.all([
    Registrant.find({ webinarId: w._id }).select('name email createdAt watch audience payment answers').limit(20_000).lean<RegLean[]>(),
    chatCounts(w._id as mongoose.Types.ObjectId),
    loadInteract(sessionId),
    showSecOf(session, now),
    recapPeak(sessionId),
  ]);
  const counts = interactCounts(interact);
  const facts: AttendeeFacts[] = regs.filter((r) => hasAccess(r.payment)).map((r) => {
    const id = String(r._id);
    const c = counts.get(attendeeKey(id)) ?? { questions: 0, upvotes: 0, votes: 0 };
    return {
      id, name: r.name, email: r.email, registeredAt: new Date(r.createdAt).getTime(),
      liveSec: r.watch?.liveSec ?? 0, replaySec: r.watch?.replaySec ?? 0,
      joinedAt: ms(r.watch?.liveFirstAt), leftAt: ms(r.watch?.liveLastAt), replayFirstAt: ms(r.watch?.replayFirstAt),
      chat: chat.get(id) ?? 0, hands: r.audience?.hands ?? 0, ...c, answers: r.answers ?? [],
    };
  });
  const rows = rowsOf(facts, showSec);
  const fallback = peakFromStretches(rows.filter((r) => r.joinedAt !== null && r.leftAt !== null).map((r) => ({ from: r.joinedAt as number, to: r.leftAt as number })));
  const peak = recap.peak >= fallback.peak ? recap : fallback;
  const fields = w.fields.map((f) => ({ id: f.id, label: f.label.slice(0, 120) }));
  return { summary: summaryOf(rows, { showSec, peak: peak.peak, peakAt: peak.at }), rows, scoreExplained: SCORE_EXPLAINED, score: SCORE, fields };
}

const when = (v: number | null): string => (v === null ? '' : new Date(v).toISOString().replace('T', ' ').slice(0, 19));
const minutes = (sec: number): string => (sec / 60).toFixed(1);

/** One row per registrant, times in UTC, spreadsheet formulas defused (csvCell). */
export function analyticsCsv(a: WebinarAnalytics): string {
  const head = ['Name', 'Email', 'Registered (UTC)', 'Attended live', 'Joined (UTC)', 'Left (UTC)', 'Live minutes', 'Replay minutes',
    'Chat messages', 'Questions', 'Upvotes', 'Poll votes', 'Raised hands', 'Engagement score', ...a.fields.map((f) => f.label)];
  const body = a.rows.map((r) => [
    r.name, r.email, when(r.registeredAt), r.attended ? 'Yes' : 'No', when(r.joinedAt), when(r.leftAt), minutes(r.liveSec), minutes(r.replaySec),
    String(r.chat), String(r.questions), String(r.upvotes), String(r.votes), String(r.hands), String(r.score),
    ...a.fields.map((f) => r.answers?.find((x) => x.fieldId === f.id)?.value ?? ''),
  ]);
  const note = [`Engagement score: ${a.scoreExplained}`];
  return [head, ...body, [], note].map((cells) => cells.map(csvCell).join(',')).join('\r\n');
}
