import mongoose from 'mongoose';
import { WITH_TRASHED } from '../models/trash';
import Meeting, { type IMeeting } from '../models/Meeting';
import MeetingMemory from '../models/MeetingMemory';
import Session from '../models/Session';
import User from '../models/User';
import { logger } from '../utils/logger';
import { factsOf, itemsFor, mergePlan, seriesKey, type Family, type MemoryItem } from '../utils/meetingMemory';
import { getLlm, type LlmClient } from './llm';
import { memoryFactsAi } from './meetingMemoryAi';
import { autoNotes, notesFromLines, notesOf } from './meetingNotesStore';
import { isMeetingCrew, meetingReader, type MeetingFacts } from './meetingReaders';
import { hidesAny, mayRead as mayReadLine } from '../utils/meetingRoomLines';
import { llmUnder, policyFor } from './meetingPolicy';
import { meetingAutomationOf } from './billing/meetingSeats';

/**
 * Meeting memory (tracker mtg-memory): what Cue keeps for a person across
 * their meetings. Built when a meeting ends and kept in step when its notes
 * change (edits, rewrites, ticks), from the notes and the transcript
 * (utils/meetingMemory.ts), plus facts by the language model at the end when
 * ANTHROPIC_API_KEY is set (services/meetingMemoryAi.ts).
 *
 * Whose memory: the host's, unless they said "don't remember this meeting";
 * anyone else who may read the meeting (services/meetingReaders.ts) only after
 * they choose "Remember this meeting". Nobody whose memory is turned off, and
 * never a join-link guest. Each row is private to its owner.
 */

type MemoryMeeting = Pick<IMeeting, '_id' | 'sessionId' | 'workspaceId' | 'userId' | 'name' | 'status' | 'startedAt' | 'endedAt' | 'lines' | 'people' | 'optedOut' | 'sharedWith' | 'notes' | 'memoryOff' | 'memoryOn' | 'unremembered' | 'crew'>;

/** Whether the meeting is in this person's memory by its own lists (the account switch is checked apart). */
export function remembers(m: { userId: unknown; memoryOff?: string[]; memoryOn?: string[] }, userId: string): boolean {
  if ((m.memoryOff ?? []).includes(userId)) return false;
  return String(m.userId) === userId || (m.memoryOn ?? []).includes(userId);
}

/** Signed in, not a join-link guest, memory not turned off. */
export async function memoryEnabled(userId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return false;
  const u = await User.findById(userId).select('provider meetingMemoryOff').lean<{ provider?: string; meetingMemoryOff?: boolean }>();
  return Boolean(u) && u?.provider !== 'guest' && !u?.meetingMemoryOff;
}

/** Whether the person may read the meeting now (services/meetingReaders.ts); the host always may. */
async function mayRead(m: MeetingFacts, userId: string): Promise<boolean> {
  return String(m.userId) === userId || Boolean(await meetingReader(m, userId));
}

/**
 * Who keeps the meeting: the host and those who chose it, re-checked on every
 * rebuild. Someone who chose it but may no longer read the meeting (taken off
 * the share list, no longer a workspace admin) loses what they kept from it
 * and is taken off `memoryOn`.
 */
async function ownersOf(m: MemoryMeeting): Promise<string[]> {
  const ids = [...new Set([String(m.userId), ...(m.memoryOn ?? [])])].filter((id) => remembers(m, id) && mongoose.Types.ObjectId.isValid(id));
  if (!ids.length) return [];
  const readers: string[] = [];
  for (const id of ids) {
    if (await mayRead(m, id)) readers.push(id); else await forgetMeetingFor(m._id, id);
  }
  const users = await User.find({ _id: { $in: readers } }).select('provider meetingMemoryOff').lean<Array<{ _id: unknown; provider?: string; meetingMemoryOff?: boolean }>>();
  return readers.filter((id) => users.some((u) => String(u._id) === id && u.provider !== 'guest' && !u.meetingMemoryOff));
}

async function seriesOf(m: MemoryMeeting): Promise<string> {
  const s = await Session.findById(m.sessionId).select('projectId').lean<{ projectId?: unknown }>();
  return seriesKey(m.name, s?.projectId);
}

function fieldsOf(item: MemoryItem): { set: Record<string, unknown>; unset: Record<string, 1> } {
  const set: Record<string, unknown> = { kind: item.kind, text: item.text, about: item.about, source: item.source, forgotten: false };
  const unset: Record<string, 1> = {};
  for (const k of ['lineId', 'startMs', 'owner', 'ownerUserId', 'due', 'done'] as const) {
    if (item[k] === undefined) unset[k] = 1; else set[k] = item[k];
  }
  return { set, unset };
}

/** Lands one rebuild of a meeting on one person's memory (utils/meetingMemory.ts mergePlan). */
async function applyItems(ownerId: string, m: MemoryMeeting, series: string, items: MemoryItem[], families: Family[]): Promise<void> {
  const userId = new mongoose.Types.ObjectId(ownerId);
  // Items in the Trash count as forgotten, so a rebuild neither re-adds nor rewrites them (agent-soft-delete).
  const stored = await MeetingMemory.find({ userId, meetingId: m._id }).setOptions(WITH_TRASHED).select('key source forgotten deletedAt').lean<Array<{ _id: unknown; key?: string; source: string; forgotten: boolean; deletedAt?: Date | null }>>();
  const plan = mergePlan(stored.map((r) => ({ id: String(r._id), key: r.key, source: r.source, forgotten: r.forgotten || Boolean(r.deletedAt) })), items, families);
  const base = { meetingName: m.name, meetingAt: m.startedAt, sessionId: m.sessionId, series };
  const ops: Parameters<typeof MeetingMemory.bulkWrite>[0] = [];
  for (const item of plan.write) {
    const { set, unset } = fieldsOf(item);
    ops.push({ updateOne: { filter: { userId, meetingId: m._id, key: item.key }, update: { $set: { ...set, ...base }, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, upsert: true } });
  }
  for (const { id, item } of plan.status) {
    ops.push({ updateOne: { filter: { _id: id }, update: { $set: { ...base, ...(item.done === undefined ? {} : { done: item.done }), ...(item.due ? { due: item.due } : {}) } } } });
  }
  if (plan.remove.length) ops.push({ deleteMany: { filter: { _id: { $in: plan.remove } } } });
  if (ops.length) await MeetingMemory.bulkWrite(ops, { ordered: false });
}

export interface SyncOptions {
  /** Ask the language model for facts too (once, when the meeting ends). */
  ai?: boolean;
  /** Only this person's memory (they just chose to remember the meeting). */
  only?: string;
  /** For checks: a fake client. */
  llm?: LlmClient;
  /**
   * The automatic build when the meeting ends: follows the meeting's payer
   * (services/billing/meetingSeats.ts). Read-only or no payer keeps nothing;
   * a plan without autopilot keeps the notes and rules but asks no model.
   */
  auto?: boolean;
}

/** The options an automatic build may use, or null when nothing automatic runs for this meeting's payer. */
async function autoOptions(m: MemoryMeeting, opts: SyncOptions): Promise<SyncOptions | null> {
  if (!opts.auto) return opts;
  const level = await meetingAutomationOf(m);
  if (level === 'full') return opts;
  logger.info('Meeting memory: automatic build limited by the plan', { meetingId: String(m._id), level });
  return level === 'none' ? null : { ...opts, ai: false };
}

async function aiFacts(m: MemoryMeeting, lines: MemoryMeeting['lines'], aiWriting: boolean, opts: SyncOptions): Promise<MemoryItem[] | null> {
  if (!opts.ai) return null;
  const llm = llmUnder({ aiWriting }, opts.llm ?? getLlm());
  if (!llm.available) return null;
  try {
    return await memoryFactsAi(llm, String(m.userId), { lines, people: m.people });
  } catch (error) {
    logger.warn('Meeting memory AI facts failed', { error: (error as Error).message });
    return null;
  }
}

/**
 * The notes memory keeps: read from the remembered lines only. Notes stored
 * from the transcript (auto/AI) drop items taken from a quiet speaker's line,
 * and their summary is read again without those lines; the host's own edited
 * text is theirs and kept as written.
 */
function rememberedNotes(m: MemoryMeeting, lines: MemoryMeeting['lines']) {
  if (lines.length === m.lines.length) return notesOf(m).notes;
  const fromQuiet = new Set(m.lines.filter((l) => !lines.includes(l)).map((l) => l.id));
  const stored = notesOf(m);
  if (!stored.saved) return autoNotes({ ...m, lines });
  const n = stored.notes;
  const keep = <T extends { lineId?: string }>(items: T[]) => items.filter((i) => !i.lineId || !fromQuiet.has(i.lineId));
  return { ...n, decisions: keep(n.decisions), actions: keep(n.actions), summary: n.source === 'edited' ? n.summary : autoNotes({ ...m, lines }).summary };
}

/** Builds or updates the memory of an ended meeting for everyone who keeps it. Returns how many people it was kept for. */
export async function syncMeetingMemory(meetingId: string, asked: SyncOptions = {}): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(meetingId)) return 0;
  const m = await Meeting.findById(meetingId).select('sessionId workspaceId userId name status startedAt endedAt lines people optedOut sharedWith notes memoryOff memoryOn unremembered crew').lean<MemoryMeeting>();
  if (!m || m.status !== 'ended') return 0;
  const opts = await autoOptions(m, asked);
  if (!opts) return 0;
  // The workspace's meeting rules (utils/meetingPolicy.ts): memory off keeps nothing new; AI writing off keeps the model out.
  const { policy } = await policyFor(m);
  if (!policy.memory) return 0;
  const all = await ownersOf(m);
  const owners = opts.only ? all.filter((id) => id === opts.only) : all;
  if (!owners.length) return 0;
  // People who asked not to be remembered: their words and facts about them stay out.
  const quiet = new Set(m.unremembered ?? []);
  const lines = m.lines.filter((l) => !quiet.has(l.userId));
  const notes = rememberedNotes(m, lines);
  const ai = await aiFacts(m, lines, policy.aiWriting, opts);
  const notQuiet = (f: MemoryItem) => !f.about.some((p) => p.userId !== undefined && quiet.has(p.userId));
  const facts = [...factsOf(lines), ...(ai ?? [])].filter(notQuiet);
  const families: Family[] = ai ? ['notes', 'rules', 'ai'] : ['notes', 'rules'];
  const series = await seriesOf(m);
  for (const owner of owners) {
    // The crew (host, co-hosts) keep every room. Anyone else not in every breakout room keeps only what they may
    // read (utils/meetingRoomLines.ts), fail closed.
    // Whether anything is hidden is read from the whole transcript, before the quiet filter: a room whose only
    // speakers are quiet is still hidden. Then notes read by rules from lines both readable and not quiet,
    // facts from those lines, and no AI facts (those may draw on any room).
    if (hidesAny(m.lines, owner, await isMeetingCrew(m, owner))) {
      const mine = m.lines.filter((l) => mayReadLine(l, owner, false) && !quiet.has(l.userId));
      const own = notesFromLines(notesOf(m).notes, mine, m);
      await applyItems(owner, m, series, itemsFor(owner, own, m.people, factsOf(mine).filter(notQuiet)), ['notes', 'rules']);
      continue;
    }
    await applyItems(owner, m, series, itemsFor(owner, notes, m.people, facts), families);
  }
  return owners.length;
}

/** Fire and forget from the routes that change a meeting: memory never fails a save. */
export function rememberLater(meetingId: unknown, opts: SyncOptions = {}): void {
  void syncMeetingMemory(String(meetingId), opts).catch((error: unknown) => logger.warn('Meeting memory not updated', { error: (error as Error).message }));
}

/**
 * "Remember this meeting" on or off for one person. Off drops what was kept
 * from it, at once, for anyone. On only for someone who may read the meeting
 * (services/meetingReaders.ts): false, and nothing changed, otherwise.
 */
export async function setRemember(m: MeetingFacts & Pick<IMeeting, '_id' | 'status'>, userId: string, remember: boolean): Promise<boolean> {
  const host = String(m.userId) === userId;
  if (!remember) {
    await Meeting.updateOne({ _id: m._id }, { $addToSet: { memoryOff: userId }, $pull: { memoryOn: userId } });
    await MeetingMemory.deleteMany({ userId: new mongoose.Types.ObjectId(userId), meetingId: m._id });
    return true;
  }
  if (!mongoose.Types.ObjectId.isValid(userId) || !(await mayRead(m, userId))) return false;
  await Meeting.updateOne({ _id: m._id }, { $pull: { memoryOff: userId }, ...(host ? {} : { $addToSet: { memoryOn: userId } }) });
  if (m.status === 'ended') await syncMeetingMemory(String(m._id), { only: userId });
  return true;
}

/** Someone lost access to a meeting (removed from its share list): what they kept from it goes. */
export async function forgetMeetingFor(meetingId: unknown, userId: string): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return;
  await Promise.all([
    Meeting.updateOne({ _id: meetingId }, { $pull: { memoryOn: userId } }),
    MeetingMemory.deleteMany({ userId: new mongoose.Types.ObjectId(userId), meetingId }),
  ]);
}
