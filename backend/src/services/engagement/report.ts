import mongoose from 'mongoose';
import type { ISession } from '../../models/Session';
import Session from '../../models/Session';
import { ViewerStats } from '../../models/ViewerStats';
import { StreamRun } from '../../models/Usage';
import { StreamChatMessage } from '../../models/StreamChatMessage';
import AudienceMessage from '../../models/AudienceMessage';
import { AlertLog } from '../../models/AlertLog';
import { loadInteract } from '../interactStore';
import { tallyPoll } from '../../utils/polls';
import { ENGAGEMENT_TOP_CHATTERS } from '../../config/liveInsightLimits';
import {
  alertsSummary, chatPerMinute, interactSummary, overallViewers, streamViewers, type StreamViewers,
} from '../../utils/engagementReport';

/**
 * One session's engagement report (tracker ana-session-engagement; rules in
 * utils/engagementReport.ts). Everything is read from rows the session
 * already keeps; nothing new is tracked except platform alerts
 * (models/AlertLog.ts). Each part says when it has nothing:
 * - viewers: the viewer recap of each live stream (models/ViewerStats.ts),
 *   only destinations that could count;
 * - chat: the combined stream chat saved while takes recorded
 *   (models/StreamChatMessage.ts; the watch page's own lines from
 *   models/AudienceMessage.ts), with top chatters by shown name;
 * - polls and Q&A: the session's interaction state;
 * - alerts and tips: platform alerts, plus paid chat (Super Chats, Bits).
 */

type Id = mongoose.Types.ObjectId;
type ChatRow = { at: Date };

async function viewersOf(sessionId: string): Promise<{ streams: StreamViewers[]; live: boolean }> {
  const rows = await ViewerStats.find({ sessionId }).sort({ startedAt: 1 }).limit(20)
    .select('startedAt endedAt dests').lean<Array<{ startedAt: Date; endedAt?: Date; dests: Array<{ status: string; points: Array<{ at: number; n: number }> }> }>>();
  const streams = rows.flatMap((r) => {
    const v = streamViewers({ startedAt: new Date(r.startedAt).getTime(), endedAt: r.endedAt ? new Date(r.endedAt).getTime() : null, dests: r.dests ?? [] });
    return v ? [v] : [];
  });
  return { streams, live: rows.some((r) => !r.endedAt) };
}

/** The windows the session was on air: viewer recaps, else stream runs. */
async function airWindows(sessionId: string, streams: StreamViewers[], now: number): Promise<Array<{ startedAt: number; endedAt: number }>> {
  if (streams.length) return streams.map((s) => ({ startedAt: s.startedAt, endedAt: s.endedAt ?? now }));
  const runs = await StreamRun.find({ sessionId }).sort({ startedAt: 1 }).limit(20).select('startedAt endedAt').lean<Array<{ startedAt: Date; endedAt?: Date }>>();
  return runs.map((r) => ({ startedAt: new Date(r.startedAt).getTime(), endedAt: r.endedAt ? new Date(r.endedAt).getTime() : now }));
}

async function chatOf(sid: Id, windows: Array<{ startedAt: number; endedAt: number }>) {
  const notRemoved = { removed: { $exists: false } };
  // Watch-page lines bridged into the stream chat are counted once, from the watch page.
  const stream = { sessionId: sid, platform: { $ne: 'cue' }, ...notRemoved };
  const [byPlatform, top, watchCount, watchTop, streamAt, watchAt] = await Promise.all([
    StreamChatMessage.aggregate<{ _id: string; n: number }>([{ $match: stream }, { $group: { _id: '$platform', n: { $sum: 1 } } }]),
    StreamChatMessage.aggregate<{ _id: { a: string; p: string }; n: number }>([{ $match: stream }, { $group: { _id: { a: '$author', p: '$platform' }, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: ENGAGEMENT_TOP_CHATTERS }]),
    AudienceMessage.countDocuments({ sessionId: sid }),
    AudienceMessage.aggregate<{ _id: string; n: number }>([{ $match: { sessionId: sid } }, { $group: { _id: '$name', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: ENGAGEMENT_TOP_CHATTERS }]),
    StreamChatMessage.find(stream).select('at').limit(50_000).lean<ChatRow[]>(),
    AudienceMessage.find({ sessionId: sid }).select('createdAt').limit(50_000).lean<Array<{ createdAt: Date }>>(),
  ]);
  const platforms: Record<string, number> = Object.fromEntries(byPlatform.map((p) => [p._id, p.n]));
  if (watchCount) platforms.watch = watchCount;
  const chatters = [...top.map((t) => ({ name: t._id.a, platform: t._id.p, messages: t.n })), ...watchTop.map((t) => ({ name: t._id, platform: 'watch', messages: t.n }))]
    .sort((a, b) => b.messages - a.messages).slice(0, ENGAGEMENT_TOP_CHATTERS);
  const times = [...streamAt.map((r) => new Date(r.at).getTime()), ...watchAt.map((r) => new Date(r.createdAt).getTime())];
  return {
    total: Object.values(platforms).reduce((a, b) => a + b, 0),
    platforms,
    topChatters: chatters,
    perMinute: windows.map((w) => chatPerMinute(times, w.startedAt, w.endedAt)),
  };
}

async function interactOf(sessionId: string) {
  const state = await loadInteract(sessionId);
  const polls = state.polls.filter((p) => p.status !== 'draft').map((p) => ({ question: p.question, status: p.status, voters: tallyPoll(p).voters }));
  return interactSummary(polls, state.questions.map((q) => ({ answered: q.answered, upvotes: q.upvoters.length, status: q.status })));
}

async function alertsOf(sid: Id) {
  const [alerts, paid] = await Promise.all([
    AlertLog.find({ sessionId: sid }).select('kind amount currency').limit(20_000).lean<Array<{ kind: string; amount?: number; currency?: string }>>(),
    StreamChatMessage.find({ sessionId: sid, 'highlight.amount': { $gt: 0 } }).select('highlight').limit(20_000).lean<Array<{ highlight?: { kind: string; amount?: number; currency?: string } }>>(),
  ]);
  return alertsSummary(alerts, paid.flatMap((m) => (m.highlight ? [m.highlight] : [])));
}

export async function sessionEngagement(session: ISession, now = Date.now()) {
  const sessionId = String(session._id);
  const sid = session._id as Id;
  const viewers = await viewersOf(sessionId);
  const windows = await airWindows(sessionId, viewers.streams, now);
  const [chat, interact, alerts] = await Promise.all([chatOf(sid, windows), interactOf(sessionId), alertsOf(sid)]);
  return {
    session: { id: sessionId, name: session.name, startedAt: session.startedAt ?? null, endedAt: session.endedAt ?? null, live: viewers.live },
    aired: windows.map((w) => ({ startedAt: w.startedAt, endedAt: w.endedAt })),
    viewers: { overall: overallViewers(viewers.streams), streams: viewers.streams },
    chat,
    interact,
    alerts,
  };
}

export type SessionEngagement = Awaited<ReturnType<typeof sessionEngagement>>;

/** The caller's hosted sessions that went on air, newest first (Publish > Live shows). */
export async function engagementSessions(userId: string, limit = 30) {
  const uid = new mongoose.Types.ObjectId(userId);
  const ran = await StreamRun.aggregate<{ _id: string; last: Date }>([
    { $match: { userId: uid } }, { $group: { _id: '$sessionId', last: { $max: '$startedAt' } } }, { $sort: { last: -1 } }, { $limit: limit },
  ]);
  const ids = ran.map((r) => r._id).filter((id) => mongoose.Types.ObjectId.isValid(id));
  const rows = await Session.find({ _id: { $in: ids }, userId: uid }).select('name').lean<Array<{ _id: Id; name: string }>>();
  const names = new Map(rows.map((r) => [String(r._id), r.name]));
  return ran.filter((r) => names.has(r._id)).map((r) => ({ id: r._id, name: names.get(r._id) as string, airedAt: r.last }));
}
