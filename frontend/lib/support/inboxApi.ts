import { api } from '@/lib/api';
import { getData, failureOf } from '@/lib/net/loadError';

/**
 * REST for the staff support inbox (backend controllers/supportStaffController.ts,
 * routes under /api/support/staff, staff only: SUPPORT_STAFF_IDS). The person's
 * side lives in components/support/supportApi.ts.
 */

export type InboxView = 'waiting' | 'mine' | 'unassigned' | 'answered' | 'closed' | 'all';
export type SlaState = 'none' | 'ok' | 'soon' | 'breached';
export type NoticeLevel = 'maintenance' | 'degraded' | 'outage';

export interface InboxPerson { id: string; name: string; email?: string; guest: boolean }

export interface InboxRow {
  id: string;
  person: InboxPerson;
  role: string;
  preview: string;
  lastFrom: string;
  status: 'open' | 'closed';
  state: 'waiting' | 'answered' | 'closed';
  assignee: InboxPerson | null;
  waitingSince: string | null;
  sla: SlaState;
  dueAt: string | null;
  messages: number;
  notes: number;
  /** Minutes to the first team reply and to being closed; null while not yet. Older servers leave them out. */
  firstResponseMins?: number | null;
  resolutionMins?: number | null;
  /** Waiting past the promised reply time. */
  overdue?: boolean;
  createdAt?: string;
  updatedAt: string;
}

/** The inbox's summary strip (backend services/support/staffRules.ts inboxSummary). */
export interface InboxSummary {
  days: number;
  conversations: number;
  medianFirstResponseMins: number | null;
  medianResolutionMins: number | null;
  withinPromisePct: number | null;
  overdue: number;
  dueSoon: number;
}

export interface StaffNotice { level: NoticeLevel; body: string; startedAt: string; resolvedAt: string | null }

export interface InboxList {
  view: InboxView;
  threads: InboxRow[];
  counts: Record<InboxView, number>;
  team: InboxPerson[];
  me: string;
  notice: StaffNotice | null;
  summary?: InboxSummary;
  replyPromise: string;
  setup: { email: boolean; inbound: boolean; helpdesk: boolean };
}

export interface StaffMessage { id: string; from: 'person' | 'team'; body: string; createdAt: string; via?: 'app' | 'email'; staff?: InboxPerson }
export interface StaffNote { id: string; author: InboxPerson; body: string; createdAt: string }
export interface AuditLine { actorId: string | null; action: string; detail?: string; at: string }

export interface StaffThread {
  id: string;
  status: 'open' | 'closed';
  sessionId?: string;
  replyEmail?: string;
  context?: Record<string, unknown>;
  row: InboxRow;
  messages: StaffMessage[];
  notes: StaffNote[];
  firstReplyAt: string | null;
  createdAt: string;
}

export interface StaffThreadResult { thread: StaffThread; audit: AuditLine[] }

const base = '/api/support/staff';

export const loadInbox = (view: InboxView): Promise<InboxList> =>
  getData(`${base}/threads?view=${encodeURIComponent(view)}`, (b) => (Array.isArray(b.threads) ? (b as unknown as InboxList) : undefined));

export const loadStaffThread = (id: string): Promise<StaffThreadResult> =>
  getData(`${base}/threads/${encodeURIComponent(id)}`, (b) => (b.thread ? { thread: b.thread as StaffThread, audit: (b.audit as AuditLine[]) ?? [] } : undefined));

async function write(method: 'post' | 'patch' | 'delete', path: string, body?: unknown): Promise<Record<string, unknown>> {
  const r = await api[method]<unknown>(`${base}${path}`, body);
  if (r.success === false) throw failureOf(r);
  return r as unknown as Record<string, unknown>;
}

const threadOf = (b: Record<string, unknown>): StaffThread => b.thread as StaffThread;

export const sendStaffReply = async (id: string, body: string, close: boolean): Promise<StaffThread> =>
  threadOf(await write('post', `/threads/${encodeURIComponent(id)}/replies`, { body, close }));

export const addStaffNote = async (id: string, body: string): Promise<StaffThread> =>
  threadOf(await write('post', `/threads/${encodeURIComponent(id)}/notes`, { body }));

export const updateStaffThread = async (id: string, change: { assigneeId?: string | null; status?: 'open' | 'closed' }): Promise<StaffThread> =>
  threadOf(await write('patch', `/threads/${encodeURIComponent(id)}`, change));

export const postNotice = async (level: NoticeLevel, body: string): Promise<void> => { await write('post', '/notice', { level, body }); };
export const resolveNotice = async (): Promise<void> => { await write('delete', '/notice'); };

let staffCheck: Promise<boolean> | null = null;
/** Whether the signed-in person is on the support team; asked once per page load. */
export function isSupportStaff(): Promise<boolean> {
  if (!staffCheck) {
    staffCheck = api.get<unknown>(`${base}/me`).then((r) => r.success !== false && (r as unknown as { staff?: boolean }).staff === true, () => false);
  }
  return staffCheck;
}
