import mongoose from 'mongoose';
import { SupportThread, type ISupportThread, type SupportStatus } from '../../models/SupportThread';
import User from '../../models/User';
import {
  deriveWaitingSince, inboxSummary, personState, slaState, ticketTimes, viewFilter, viewSort, INBOX_VIEWS,
  type InboxSummary, type InboxView, type PersonState, type SlaState, type SummaryRow,
} from './staffRules';
import { isId, threadView, type SupportThreadView } from './supportThreads';

/**
 * The staff inbox's reads and writes (controllers/supportStaffController.ts).
 * Callers have already proved the caller is staff. Everything the person
 * typed is returned as data; notes and assignee live only here, never in
 * threadView (what the person sees).
 */

export interface Person { id: string; name: string; email?: string; guest: boolean }
interface UserRow { _id: mongoose.Types.ObjectId; name?: string; email?: string; provider?: string }

const LIST_LIMIT = 50;
const PREVIEW = 140;

async function people(ids: Array<mongoose.Types.ObjectId | string | null | undefined>): Promise<Map<string, Person>> {
  const unique = [...new Set(ids.filter((x): x is mongoose.Types.ObjectId | string => !!x).map(String))].filter(isId);
  const rows = unique.length ? await User.find({ _id: { $in: unique } }).select('name email provider').lean<UserRow[]>() : [];
  const out = new Map<string, Person>();
  for (const u of rows) {
    const guest = u.provider === 'guest';
    out.set(String(u._id), { id: String(u._id), name: (u.name?.trim() || 'Someone').slice(0, 80), ...(!guest && u.email ? { email: u.email } : {}), guest });
  }
  return out;
}

const fallbackPerson = (id: string): Person => ({ id, name: 'Deleted account', guest: false });

/** Threads made before waitingSince was stored get it once, from their messages. */
export async function backfillWaitingSince(): Promise<number> {
  const old = await SupportThread.find({ waitingSince: { $exists: false } }).select('messages.from messages.createdAt').limit(200);
  for (const t of old) await SupportThread.updateOne({ _id: t._id }, { $set: { waitingSince: deriveWaitingSince(t.messages) } });
  return old.length;
}

export interface InboxRow {
  id: string;
  person: Person;
  role: string;
  preview: string;
  lastFrom: string;
  status: SupportStatus;
  state: PersonState;
  assignee: Person | null;
  waitingSince: string | null;
  sla: SlaState;
  dueAt: string | null;
  messages: number;
  notes: number;
  /** Minutes to the first team reply, and to being closed (null while not yet). */
  firstResponseMins: number | null;
  resolutionMins: number | null;
  /** Waiting past the promised reply time: the row is marked. */
  overdue: boolean;
  createdAt: string;
  updatedAt: string;
}

function row(t: ISupportThread, who: Map<string, Person>, replyHours: number, now: Date): InboxRow {
  const last = t.messages[t.messages.length - 1];
  const sla = t.status === 'closed' ? { state: 'none' as const, dueAt: null } : slaState(t.waitingSince ?? null, replyHours, now);
  const assignee = t.assigneeId ? who.get(String(t.assigneeId)) ?? fallbackPerson(String(t.assigneeId)) : null;
  return {
    id: String(t._id),
    person: who.get(String(t.userId)) ?? fallbackPerson(String(t.userId)),
    role: t.role,
    preview: (last?.body ?? '').replace(/\s+/g, ' ').slice(0, PREVIEW),
    lastFrom: last?.from ?? 'person',
    status: t.status,
    state: personState(t),
    assignee,
    waitingSince: t.waitingSince ? t.waitingSince.toISOString() : null,
    sla: sla.state,
    dueAt: sla.dueAt ? sla.dueAt.toISOString() : null,
    messages: t.messages.length,
    notes: t.notes?.length ?? 0,
    ...ticketTimes(t),
    overdue: sla.state === 'breached',
    createdAt: new Date(t.createdAt).toISOString(),
    updatedAt: new Date(t.updatedAt).toISOString(),
  };
}

const SUMMARY_DAYS = 30;
const SUMMARY_FIELDS = 'createdAt firstReplyAt resolvedAt status waitingSince';

/** First response and resolution medians over the last 30 days, share within the promise, and open threads overdue or due soon. */
export async function inboxStats(replyHours: number, now = new Date()): Promise<InboxSummary> {
  const since = new Date(now.getTime() - SUMMARY_DAYS * 24 * 3600_000);
  const [recent, open] = await Promise.all([
    SupportThread.find({ createdAt: { $gte: since } }).select(SUMMARY_FIELDS).limit(5000).lean<SummaryRow[]>(),
    SupportThread.find({ status: 'open', waitingSince: { $ne: null } }).select(SUMMARY_FIELDS).limit(5000).lean<SummaryRow[]>(),
  ]);
  return inboxSummary(recent, open, replyHours, now, SUMMARY_DAYS);
}

export async function listInbox(view: InboxView, staffId: string, replyHours: number, now = new Date()): Promise<{ rows: InboxRow[]; counts: Record<InboxView, number> }> {
  await backfillWaitingSince();
  const threads = await SupportThread.find(viewFilter(view, staffId)).sort(viewSort(view)).limit(LIST_LIMIT);
  const who = await people(threads.flatMap((t) => [t.userId, t.assigneeId]));
  // Closed and All grow forever: no count, the menu shows none for them (-1).
  const counted = (v: InboxView): boolean => v !== 'all' && v !== 'closed';
  const counts = Object.fromEntries(await Promise.all(
    INBOX_VIEWS.map(async (v) => [v, counted(v) ? await SupportThread.countDocuments(viewFilter(v, staffId)) : -1] as const),
  )) as Record<InboxView, number>;
  return { rows: threads.map((t) => row(t, who, replyHours, now)), counts };
}

export interface StaffMessage { id: string; from: string; body: string; createdAt: string; via?: string; staff?: Person }
export interface StaffNote { id: string; author: Person; body: string; createdAt: string }
export interface StaffThreadView extends Omit<SupportThreadView, 'messages'> {
  row: InboxRow;
  messages: StaffMessage[];
  notes: StaffNote[];
  firstReplyAt: string | null;
}

export async function staffThread(threadId: string, replyHours: number, now = new Date()): Promise<StaffThreadView | null> {
  if (!isId(threadId)) return null;
  const t = await SupportThread.findById(threadId);
  if (!t) return null;
  const who = await people([t.userId, t.assigneeId, ...t.messages.map((m) => m.staffId), ...(t.notes ?? []).map((n) => n.authorId)]);
  const base = threadView(t);
  return {
    ...base,
    row: row(t, who, replyHours, now),
    messages: t.messages.map((m) => ({
      id: String(m._id), from: m.from, body: m.body, createdAt: new Date(m.createdAt).toISOString(),
      ...(m.via ? { via: m.via } : {}),
      ...(m.staffId ? { staff: who.get(String(m.staffId)) ?? fallbackPerson(String(m.staffId)) } : {}),
    })),
    notes: (t.notes ?? []).map((n) => ({
      id: String(n._id), author: who.get(String(n.authorId)) ?? fallbackPerson(String(n.authorId)), body: n.body, createdAt: new Date(n.createdAt).toISOString(),
    })),
    firstReplyAt: t.firstReplyAt ? t.firstReplyAt.toISOString() : null,
  };
}

export async function addNote(threadId: string, authorId: string, body: string): Promise<boolean> {
  if (!isId(threadId) || !isId(authorId)) return false;
  const r = await SupportThread.updateOne(
    { _id: threadId },
    { $push: { notes: { authorId: new mongoose.Types.ObjectId(authorId), body, createdAt: new Date() } } },
    { timestamps: false },
  );
  return r.matchedCount === 1;
}

/** Assign to a staff member, or null to unassign. The caller checks the assignee is staff. Does not touch updatedAt (no TTL reset). */
export async function assign(threadId: string, assigneeId: string | null): Promise<boolean> {
  if (!isId(threadId) || (assigneeId !== null && !isId(assigneeId))) return false;
  const r = await SupportThread.updateOne(
    { _id: threadId },
    { $set: { assigneeId: assigneeId ? new mongoose.Types.ObjectId(assigneeId) : null } },
    { timestamps: false },
  );
  return r.matchedCount === 1;
}

/** Close, or reopen. Closing stops the reply clock; reopening restarts it only when the person spoke last. */
export async function setStatus(threadId: string, status: SupportStatus): Promise<ISupportThread | null> {
  if (!isId(threadId)) return null;
  const t = await SupportThread.findById(threadId);
  if (!t) return null;
  const waitingSince = status === 'closed' ? null : deriveWaitingSince(t.messages);
  // Resolution time: when it was last closed; reopening clears it.
  const change = status === 'closed' ? { $set: { status, waitingSince, resolvedAt: new Date() } } : { $set: { status, waitingSince }, $unset: { resolvedAt: 1 } };
  return SupportThread.findOneAndUpdate({ _id: threadId }, change, { new: true });
}

/** Staff names for the assign menu, from SUPPORT_STAFF_IDS. */
export async function staffPeople(ids: Iterable<string>): Promise<Person[]> {
  const map = await people([...ids]);
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}
