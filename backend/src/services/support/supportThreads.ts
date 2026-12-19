import mongoose from 'mongoose';
import { SupportThread, type ISupportThread, type SupportAuthor, type SupportContext, type SupportStatus } from '../../models/SupportThread';
import { SUPPORT_MAX_MESSAGES, type CreateInput } from './supportRules';
import { personState, replyTimes, type PersonState } from './staffRules';

/**
 * Support threads in Mongo. Every read and write by the person is scoped to
 * their own userId: someone else's thread answers exactly like a missing one.
 * Email and socket delivery live in supportDelivery.ts, so this file (and its
 * check) never sends anything.
 */

export interface SupportMessageView { id: string; from: SupportAuthor; body: string; createdAt: string }
export interface SupportThreadView {
  id: string;
  status: SupportStatus;
  /** waiting (for the team), answered, closed: what the person's panel says. */
  state: PersonState;
  sessionId?: string;
  replyEmail?: string;
  context?: SupportContext;
  messages: SupportMessageView[];
  /** Oldest message the team has not answered yet (the person's screen adds the promised hours to it); null once answered. */
  waitingSince: string | null;
  /** Minutes the team's latest reply took (Intercom's "replied in"), when there is one. */
  lastReplyMins: number | null;
  createdAt: string;
  updatedAt: string;
}

const LIST_LIMIT = 5;
export const isId = (v: string): boolean => mongoose.Types.ObjectId.isValid(v) && /^[a-f0-9]{24}$/i.test(v);

/** What the person sees. Internal notes, assignee and which staff member wrote a reply are never in it. */
export function threadView(t: ISupportThread): SupportThreadView {
  return {
    id: String(t._id),
    status: t.status,
    state: personState(t),
    ...(t.sessionId ? { sessionId: String(t.sessionId) } : {}),
    ...(t.replyEmail ? { replyEmail: t.replyEmail } : {}),
    ...(t.context ? { context: t.context } : {}),
    messages: t.messages.map((m) => ({ id: String(m._id), from: m.from, body: m.body, createdAt: new Date(m.createdAt).toISOString() })),
    waitingSince: t.status === 'open' && t.waitingSince ? new Date(t.waitingSince).toISOString() : null,
    lastReplyMins: replyTimes(t.messages).pop() ?? null,
    createdAt: new Date(t.createdAt).toISOString(),
    updatedAt: new Date(t.updatedAt).toISOString(),
  };
}

export async function createThread(userId: string, input: CreateInput & { replyEmail?: string }): Promise<ISupportThread> {
  const sessionId = input.context?.sessionId;
  const now = new Date();
  return SupportThread.create({
    userId: new mongoose.Types.ObjectId(userId),
    ...(sessionId ? { sessionId: new mongoose.Types.ObjectId(sessionId) } : {}),
    role: input.context?.role ?? 'other',
    ...(input.replyEmail ? { replyEmail: input.replyEmail } : {}),
    ...(input.context ? { context: input.context } : {}),
    messages: [{ from: 'person', body: input.body, createdAt: now, via: 'app' }],
    status: 'open',
    waitingSince: now,
  });
}

export async function getOwnThread(userId: string, threadId: string): Promise<ISupportThread | null> {
  if (!isId(threadId) || !isId(userId)) return null;
  return SupportThread.findOne({ _id: threadId, userId });
}

/** The person's latest threads, newest first, so a reopened panel shows replies that came while it was shut. */
export async function listOwnThreads(userId: string): Promise<ISupportThread[]> {
  if (!isId(userId)) return [];
  return SupportThread.find({ userId }).sort({ updatedAt: -1 }).limit(LIST_LIMIT);
}

export type AppendResult = { thread: ISupportThread } | { refused: 'not-found' | 'too-many' };

/**
 * Adds the person's message in one atomic update: only their own thread, only
 * while it is under the message cap. Writing to a closed thread reopens it.
 */
export async function appendPersonMessage(
  userId: string, threadId: string, body: string, replyEmail?: string, via: 'app' | 'email' = 'app',
): Promise<AppendResult> {
  if (!isId(threadId) || !isId(userId)) return { refused: 'not-found' };
  const now = new Date();
  const thread = await SupportThread.findOneAndUpdate(
    { _id: threadId, userId, [`messages.${SUPPORT_MAX_MESSAGES - 1}`]: { $exists: false } },
    { $push: { messages: { from: 'person', body, createdAt: now, via } }, $set: { status: 'open', ...(replyEmail ? { replyEmail } : {}) }, $unset: { resolvedAt: 1 } },
    { new: true },
  );
  if (thread) {
    // The clock starts at the first unanswered message, so a follow-up never resets it.
    if (!thread.waitingSince) {
      await SupportThread.updateOne({ _id: thread._id, waitingSince: { $in: [null] } }, { $set: { waitingSince: now } });
      thread.waitingSince = now;
    }
    return { thread };
  }
  const exists = await SupportThread.exists({ _id: threadId, userId });
  return { refused: exists ? 'too-many' : 'not-found' };
}

/** The team's reply (staff inbox or the key route). Not scoped to a user: the caller already proved staff or the key. */
export async function addTeamReply(threadId: string, body: string, close: boolean, staffId?: string): Promise<ISupportThread | null> {
  if (!isId(threadId)) return null;
  const now = new Date();
  const message = { from: 'team', body, createdAt: now, via: 'app', ...(staffId && isId(staffId) ? { staffId: new mongoose.Types.ObjectId(staffId) } : {}) };
  const thread = await SupportThread.findOneAndUpdate(
    { _id: threadId },
    { $push: { messages: message }, $set: { status: close ? 'closed' : 'open', waitingSince: null, ...(close ? { resolvedAt: now } : {}) }, ...(close ? {} : { $unset: { resolvedAt: 1 } }) },
    { new: true },
  );
  if (thread && !thread.firstReplyAt) {
    await SupportThread.updateOne({ _id: thread._id, firstReplyAt: { $exists: false } }, { $set: { firstReplyAt: now } });
    thread.firstReplyAt = now;
  }
  return thread;
}

export async function findThreadForTeam(threadId: string): Promise<ISupportThread | null> {
  return isId(threadId) ? SupportThread.findById(threadId) : null;
}

export async function markTeamNotified(threadId: string, at: Date): Promise<void> {
  await SupportThread.updateOne({ _id: threadId }, { $set: { teamNotifiedAt: at } });
}
