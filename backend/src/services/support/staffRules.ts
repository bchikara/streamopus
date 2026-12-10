import crypto from 'crypto';

/**
 * Pure rules for the staff side of support (services/support/supportInbox.ts,
 * controllers/supportStaffController.ts): who is staff, what the person is
 * told about the reply time, when a thread is close to or past its promise,
 * signed reply-by-email addresses, and cleaning an inbound email body. No
 * database, no env: services/support/__checks__/support-staff.check.ts runs
 * these directly.
 */

const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

/** SUPPORT_STAFF_IDS (comma or space separated) plus ADMIN_USER_ID; junk entries are dropped. */
export function staffIds(list: string, adminId: string): Set<string> {
  const ids = `${list},${adminId}`.split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter((s) => OBJECT_ID_RE.test(s));
  return new Set(ids);
}

export const isStaffId = (staff: Set<string>, userId: string | undefined): boolean =>
  !!userId && staff.has(userId.toLowerCase());

/** What the person sees about their conversation. */
export type PersonState = 'waiting' | 'answered' | 'closed';

export function personState(t: { status: string; messages: { from: string }[] }): PersonState {
  if (t.status === 'closed') return 'closed';
  const last = t.messages[t.messages.length - 1];
  return last?.from === 'team' ? 'answered' : 'waiting';
}

/**
 * The oldest person message the team has not answered: walks back from the
 * end until the last team message. Used for threads made before waitingSince
 * was stored, and to check the stored value.
 */
export function deriveWaitingSince(messages: { from: string; createdAt: Date }[]): Date | null {
  let since: Date | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].from === 'team') break;
    since = new Date(messages[i].createdAt);
  }
  return since;
}

export type SlaState = 'none' | 'ok' | 'soon' | 'breached';

/** 'soon' in the last quarter of the promise (at least 1 hour), 'breached' past it. Closed or answered: none. */
export function slaState(waitingSince: Date | null | undefined, replyHours: number, now: Date): { state: SlaState; dueAt: Date | null } {
  if (!waitingSince) return { state: 'none', dueAt: null };
  const hours = Math.max(1, replyHours);
  const dueAt = new Date(waitingSince.getTime() + hours * 3600_000);
  const left = dueAt.getTime() - now.getTime();
  if (left <= 0) return { state: 'breached', dueAt };
  const soonMs = Math.max(3600_000, hours * 3600_000 / 4);
  return { state: left <= soonMs ? 'soon' : 'ok', dueAt };
}

/** The reply-time promise in words ("a few hours", "a day", "2 days"). */
export function replyPromise(hours: number): string {
  if (hours <= 4) return 'a few hours';
  if (hours <= 12) return `${Math.round(hours)} hours`;
  if (hours <= 24) return 'a day';
  return `${Math.round(hours / 24)} days`;
}

export const INBOX_VIEWS = ['waiting', 'mine', 'unassigned', 'answered', 'closed', 'all'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export const asInboxView = (v: unknown): InboxView =>
  INBOX_VIEWS.find((x) => x === v) ?? 'waiting';

/** The Mongo filter for one inbox view. */
export function viewFilter(view: InboxView, staffId: string): Record<string, unknown> {
  switch (view) {
    case 'waiting': return { status: 'open', waitingSince: { $ne: null } };
    case 'mine': return { status: 'open', assigneeId: staffId };
    case 'unassigned': return { status: 'open', assigneeId: null };
    case 'answered': return { status: 'open', waitingSince: null };
    case 'closed': return { status: 'closed' };
    default: return {};
  }
}

/** Waiting threads oldest first (who waited longest); every other view newest activity first. */
export const viewSort = (view: InboxView): Record<string, 1 | -1> =>
  (view === 'waiting' ? { waitingSince: 1 } : { updatedAt: -1 });

// Reply by email: reply+<threadId>.<sig>@inbound-domain. The signature stops anyone
// who guesses a thread id from writing into it; the sender must also match.

const SIG_LEN = 16;

export function threadSignature(threadId: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`support-thread:${threadId.toLowerCase()}`).digest('hex').slice(0, SIG_LEN);
}

/** The per-thread reply address, or undefined when inbound mail is not set up. */
export function replyAddressFor(threadId: string, inboundAddress: string, secret: string): string | undefined {
  const at = inboundAddress.indexOf('@');
  if (!secret || at <= 0) return undefined;
  const local = inboundAddress.slice(0, at).split('+')[0];
  return `${local}+${threadId}.${threadSignature(threadId, secret)}${inboundAddress.slice(at)}`;
}

/** The thread id from a mailbox hash ("<id>.<sig>"), only when the signature matches. */
export function threadFromHash(hash: unknown, secret: string): string | null {
  if (typeof hash !== 'string' || !secret) return null;
  const m = hash.trim().toLowerCase().match(/^([a-f0-9]{24})\.([a-f0-9]{16})$/);
  if (!m) return null;
  const want = Buffer.from(threadSignature(m[1], secret));
  const got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? m[1] : null;
}

/** The mailbox hash from a To address (part between + and @), for providers that do not send it apart. */
export function hashFromAddress(to: unknown): string | null {
  if (typeof to !== 'string') return null;
  const m = to.match(/\+([^@\s>]+)@/);
  return m ? m[1] : null;
}

/** The bare address from "Name <a@b.c>" or "a@b.c", lower-cased. */
export function bareAddress(from: unknown): string | null {
  if (typeof from !== 'string') return null;
  const m = from.match(/<([^>]+)>/);
  const a = (m ? m[1] : from).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a) ? a : null;
}

/**
 * The new part of an emailed reply: the provider's stripped reply when it gave
 * one, else the text up to the first quote header ("On ... wrote:", "-----
 * Original Message", a line of ">" quotes) with the signature delimiter cut.
 */
export function stripQuotedReply(stripped: unknown, text: unknown): string {
  if (typeof stripped === 'string' && stripped.trim()) return stripped.trim();
  if (typeof text !== 'string') return '';
  const out: string[] = [];
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const t = line.trim();
    if (/^On .+wrote:$/i.test(t) || /^-{2,}\s*Original Message/i.test(t) || (/^From: .+/.test(t) && out.length > 0)) break;
    if (line.trim() === '--' || line.trim() === '-- ') break;
    if (/^>/.test(line)) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}

// Reply and resolution times (prod-human-support). Help Scout's reports pattern: first response time and
// resolution time per conversation, their medians over a period, and the share answered within the promise.

const MINUTE = 60_000;
const minutesBetween = (from: Date, to: Date): number => Math.max(0, Math.round((to.getTime() - from.getTime()) / MINUTE));

/**
 * How long each team reply took: from the first person message the team had
 * not yet answered to the reply. A team message with no person message
 * before it (a second reply in a row) is not a reply time.
 */
export function replyTimes(messages: ReadonlyArray<{ from: string; createdAt: Date }>): number[] {
  const out: number[] = [];
  let waiting: Date | null = null;
  for (const m of messages) {
    if (m.from === 'team') {
      if (waiting) out.push(minutesBetween(waiting, new Date(m.createdAt)));
      waiting = null;
    } else if (!waiting) waiting = new Date(m.createdAt);
  }
  return out;
}

export interface TicketTimes { firstResponseMins: number | null; resolutionMins: number | null }

/** First response: thread start to the first team reply. Resolution: thread start to when it was last closed. */
export function ticketTimes(t: { createdAt: Date; firstReplyAt?: Date | null; resolvedAt?: Date | null; status: string }): TicketTimes {
  return {
    firstResponseMins: t.firstReplyAt ? minutesBetween(new Date(t.createdAt), new Date(t.firstReplyAt)) : null,
    resolutionMins: t.status === 'closed' && t.resolvedAt ? minutesBetween(new Date(t.createdAt), new Date(t.resolvedAt)) : null,
  };
}

export function median(values: ReadonlyArray<number>): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

export interface InboxSummary {
  /** Days the medians and share look back over. */
  days: number;
  conversations: number;
  medianFirstResponseMins: number | null;
  medianResolutionMins: number | null;
  /** Share (0-100) of first replies sent within the promise; null before any reply. */
  withinPromisePct: number | null;
  /** Open and waiting past the promise, and within its last quarter (all open threads, any age). */
  overdue: number;
  dueSoon: number;
}

export interface SummaryRow { createdAt: Date; firstReplyAt?: Date | null; resolvedAt?: Date | null; status: string; waitingSince?: Date | null }

/** The inbox's small summary: `recent` are threads started in the last `days`, `open` every open thread. */
export function inboxSummary(recent: ReadonlyArray<SummaryRow>, open: ReadonlyArray<SummaryRow>, replyHours: number, now: Date, days = 30): InboxSummary {
  const times = recent.map(ticketTimes);
  const firsts = times.map((t) => t.firstResponseMins).filter((v): v is number => v !== null);
  const resolved = times.map((t) => t.resolutionMins).filter((v): v is number => v !== null);
  const promise = Math.max(1, replyHours) * 60;
  const states = open.map((t) => slaState(t.waitingSince ?? null, replyHours, now).state);
  return {
    days,
    conversations: recent.length,
    medianFirstResponseMins: median(firsts),
    medianResolutionMins: median(resolved),
    withinPromisePct: firsts.length ? Math.round((firsts.filter((m) => m <= promise).length / firsts.length) * 100) : null,
    overdue: states.filter((s) => s === 'breached').length,
    dueSoon: states.filter((s) => s === 'soon').length,
  };
}

/** Help-desk webhook body signature (X-Cue-Signature: sha256=<hex>). */
export function webhookSignature(body: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

interface InboundMail { from: string | null; hash: string | null; body: string }

/** Postmark inbound JSON, or a generic {from, to, text, strippedText, mailboxHash}. */
export function readInbound(raw: unknown): InboundMail {
  const b = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const fromFull = b.FromFull as Record<string, unknown> | undefined;
  const toFull = Array.isArray(b.ToFull) ? (b.ToFull as Array<Record<string, unknown>>) : [];
  const hash = str(b.MailboxHash) || str(b.mailboxHash) || str(toFull.find((t) => str(t.MailboxHash))?.MailboxHash)
    || hashFromAddress(str(b.To) ?? str(b.to)) || null;
  return {
    from: bareAddress(str(fromFull?.Email) ?? str(b.From) ?? str(b.from)),
    hash,
    body: stripQuotedReply(b.StrippedTextReply ?? b.strippedText, b.TextBody ?? b.text),
  };
}
