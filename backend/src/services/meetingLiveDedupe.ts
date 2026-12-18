import type { Types } from 'mongoose';
import Meeting, { MAX_MEETING_LINES, ONE_LIVE_INDEX, type IMeeting, type IMeetingLine } from '../models/Meeting';
import { deleteMeetingData } from './meetingPolicyAdmin';
import { meetingReader } from './meetingReaders';
import { logger } from '../utils/logger';

/**
 * Start-up migration for the one-live-meeting-per-session index
 * (models/Meeting.ts ONE_LIVE_INDEX). Before that index, two calls arriving
 * together on different instances could each start a live meeting for one
 * session; the index cannot be built while such pairs exist. For every session
 * with more than one live meeting this keeps the earliest, merges the others
 * into it, deletes the others with everything hanging off them
 * (deleteMeetingData), then builds the index. Runs before the server listens.
 * Never throws.
 *
 * The merge never loosens a privacy choice made on any of the duplicates
 * (mergeMeetings, pure): opt-outs, "don't remember what I say" and memory-off
 * are unions; memory opt-ins survive only when not turned off anywhere and the
 * person can still read the merged meeting; pauses are re-timed onto the kept
 * clock and an open pause anywhere leaves it paused; the assistant takes the
 * narrower setting; a plain call anywhere stays one (notes off); the share link stays only where every copy had it. Lines
 * the merged rules would have refused (a speaker opted out, or inside a pause,
 * on another copy) are dropped.
 */

const FIELDS = 'sessionId workspaceId userId startedAt language paused notesOn pauses optedOut people lines sharedWith shareToken assistant memoryOff memoryOn unremembered';
export type MergeIn = Pick<IMeeting, 'startedAt' | 'paused' | 'pauses' | 'optedOut' | 'people' | 'lines' | 'sharedWith' | 'memoryOff' | 'memoryOn' | 'unremembered'>
  & Partial<Pick<IMeeting, 'language' | 'shareToken' | 'assistant' | 'workspaceId' | 'userId' | 'sessionId' | 'notesOn'>> & { _id: Types.ObjectId };

const union = (lists: Array<string[] | undefined>): string[] => [...new Set(lists.flatMap((l) => l ?? []))];
const overlapsPause = (l: IMeetingLine, p: { fromMs: number; toMs?: number }) => l.startMs < (p.toMs ?? Infinity) && l.endMs > p.fromMs;

/** The narrower of the assistant settings (unset = on, everyone). */
function narrowAssistant(all: Array<MergeIn['assistant']>): MergeIn['assistant'] {
  if (all.every((a) => a === undefined)) return undefined;
  const enabled = all.every((a) => a?.enabled !== false);
  const who = all.some((a) => a?.who === 'host') ? 'host' : 'everyone';
  return { enabled, who };
}

/** Lines of every copy on the kept clock, minus what the merged rules would have refused. */
export function mergeLines(all: MergeIn[]): IMeetingLine[] {
  const [kept] = all;
  const shifts = all.map((m) => m.startedAt.getTime() - kept.startedAt.getTime());
  const pausesOf = all.map((m, i) => (m.pauses ?? []).map((p) => ({ fromMs: p.fromMs + shifts[i], ...(p.toMs === undefined ? {} : { toMs: p.toMs + shifts[i] }) })));
  const seen = new Set<string>();
  const out: IMeetingLine[] = [];
  all.forEach((m, i) => {
    for (const raw of m.lines ?? []) {
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);
      const l = { ...raw, startMs: raw.startMs + shifts[i], endMs: raw.endMs + shifts[i] };
      // Another copy had this speaker opted out, or was paused here: one meeting would have refused it.
      const refused = all.some((o, j) => j !== i && ((o.optedOut ?? []).includes(l.userId) || pausesOf[j].some((p) => overlapsPause(l, p))));
      if (!refused) out.push(l);
    }
  });
  return out.sort((a, b) => a.startMs - b.startMs).slice(0, MAX_MEETING_LINES);
}

/** The kept meeting's fields after merging `all` (kept first). memoryOn still needs the reader filter. */
export function mergeMeetings(all: MergeIn[]) {
  const [kept] = all;
  const shift = (m: MergeIn) => m.startedAt.getTime() - kept.startedAt.getTime();
  const pauses = all.flatMap((m) => (m.pauses ?? []).map((p) => ({ fromMs: p.fromMs + shift(m), ...(p.toMs === undefined ? {} : { toMs: p.toMs + shift(m) }) })))
    .sort((a, b) => a.fromMs - b.fromMs);
  const lines = mergeLines(all);
  const speakers = new Set(lines.map((l) => l.userId));
  const people: MergeIn['people'] = [];
  for (const p of all.flatMap((m) => m.people ?? [])) if (!people.some((q) => q.userId === p.userId) && speakers.has(p.userId)) people.push(p);
  const memoryOff = union(all.map((m) => m.memoryOff));
  const shared = all.map((m) => new Set(m.sharedWith ?? []));
  const linkEverywhere = all.every((m) => m.shareToken && m.shareToken === kept.shareToken);
  return {
    lines, people, pauses, memoryOff,
    paused: all.some((m) => m.paused),
    // A plain call anywhere (mtg-plain-call) stays a plain call; unset = notes on.
    notesOn: all.every((m) => m.notesOn !== false),
    optedOut: union(all.map((m) => m.optedOut)),
    unremembered: union(all.map((m) => m.unremembered)),
    memoryOn: union(all.map((m) => m.memoryOn)).filter((id) => !memoryOff.includes(id)),
    sharedWith: [...shared[0]].filter((id) => shared.every((s) => s.has(id))),
    shareToken: linkEverywhere ? kept.shareToken : undefined,
    assistant: narrowAssistant(all.map((m) => m.assistant)),
    language: kept.language ?? all.find((m) => m.language)?.language,
    workspaceId: kept.workspaceId ?? all.find((m) => m.workspaceId)?.workspaceId,
  };
}

async function settleSession(sessionId: Types.ObjectId): Promise<number> {
  const all = await Meeting.find({ sessionId, status: 'live' }).sort({ startedAt: 1, _id: 1 }).select(FIELDS).lean<MergeIn[]>();
  if (all.length < 2) return 0;
  const [kept, ...extra] = all;
  const m = mergeMeetings(all);
  if (extra.some((e) => e.workspaceId && kept.workspaceId && String(e.workspaceId) !== String(kept.workspaceId))) {
    logger.warn('Duplicate live meetings stamped with different workspaces; kept the earliest', { sessionId: String(sessionId) });
  }
  // An opt-in to memory holds only for someone who may still read the merged meeting.
  const facts = { userId: kept.userId, sessionId, startedAt: kept.startedAt, people: m.people, optedOut: m.optedOut, sharedWith: m.sharedWith };
  const memoryOn: string[] = [];
  for (const id of m.memoryOn) if (await meetingReader(facts, id)) memoryOn.push(id);
  const { shareToken, assistant, language, workspaceId, ...rest } = m;
  const set = { ...rest, memoryOn, ...(assistant ? { assistant } : {}), ...(language ? { language } : {}), ...(workspaceId ? { workspaceId } : {}) };
  await Meeting.updateOne({ _id: kept._id }, { $set: set, ...(shareToken ? {} : { $unset: { shareToken: 1 } }) });
  await deleteMeetingData(extra.map((e) => e._id));
  return extra.length;
}

/** Merges duplicate live meetings, then makes sure the index exists. Returns how many duplicates went. */
export async function settleDuplicateLiveMeetings(): Promise<number> {
  let removed = 0;
  try {
    const dups = await Meeting.aggregate<{ _id: Types.ObjectId }>([
      { $match: { status: 'live' } },
      { $group: { _id: '$sessionId', n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
    ]);
    for (const d of dups) removed += await settleSession(d._id);
    if (removed) logger.warn('Duplicate live meetings merged', { sessions: dups.length, removed });
    // Mongoose's own build at connect failed while duplicates existed; build it now.
    await Meeting.createIndexes();
    const has = (await Meeting.collection.indexes()).some((i) => i.name === ONE_LIVE_INDEX);
    if (!has) logger.error('One-live-meeting index missing after start-up', { index: ONE_LIVE_INDEX });
  } catch (error) {
    logger.error('Live meeting de-duplication failed', { error: (error as Error).message });
  }
  return removed;
}
