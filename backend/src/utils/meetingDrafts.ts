import type { ActionItem, NoteItem } from './meetingNotes';

/**
 * "Do it for me" drafts written from the meeting's notes by template, so the
 * host gets a usable draft without an AI key (services/meetingDraftsAi.ts
 * writes the same three with the language model when it is set up):
 *  - followup: the recap email (summary, decisions, action items grouped per
 *    owner), the way Granola and Fathom draft the follow-up;
 *  - decisions: one paragraph saying what was settled, for a decision log;
 *  - agenda: the next meeting's agenda built from the items still open.
 * Every draft is shown to the host to edit; nothing here sends anything. Pure.
 */

export type DraftKind = 'followup' | 'decisions' | 'agenda';
export const DRAFT_KINDS: readonly DraftKind[] = ['followup', 'decisions', 'agenda'];
export const isDraftKind = (v: unknown): v is DraftKind => typeof v === 'string' && (DRAFT_KINDS as readonly string[]).includes(v);

export interface DraftInput {
  meetingName: string;
  /** The meeting's day as people read it ("Wednesday, November 25"). */
  dayLabel: string;
  host: string;
  summary: string;
  decisions: ReadonlyArray<NoteItem>;
  actions: ReadonlyArray<ActionItem>;
  /** yyyy-mm-dd -> "Fri, Dec 4" in the meeting's zone. */
  dueLabel: (day: string) => string;
}

export interface Draft { subject: string; body: string }

export const NO_OWNER = 'No owner yet';

/** Action items grouped by owner, owners in the order they first appear, unowned last. */
export function byOwner(actions: ReadonlyArray<ActionItem>): Array<{ owner: string; items: ActionItem[] }> {
  const groups = new Map<string, ActionItem[]>();
  for (const a of actions) {
    const key = a.owner?.trim() || NO_OWNER;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const out = [...groups.entries()].map(([owner, items]) => ({ owner, items }));
  return [...out.filter((g) => g.owner !== NO_OWNER), ...out.filter((g) => g.owner === NO_OWNER)];
}

const itemLine = (a: ActionItem, d: DraftInput): string =>
  `- ${a.text}${a.due ? ` (due ${d.dueLabel(a.due)})` : ''}${a.done ? ' (done)' : ''}`;

export function followUpDraft(d: DraftInput): Draft {
  const parts: string[] = ['Hi everyone,', `Thanks for joining ${d.meetingName}. Here is a quick recap.`];
  if (d.summary.trim()) parts.push(`Summary\n${d.summary.trim()}`);
  if (d.decisions.length) parts.push(`Decisions\n${d.decisions.map((x) => `- ${x.text}`).join('\n')}`);
  if (d.actions.length) {
    const groups = byOwner(d.actions).map((g) => `${g.owner}\n${g.items.map((a) => itemLine(a, d)).join('\n')}`);
    parts.push(`Action items\n\n${groups.join('\n\n')}`);
  } else {
    parts.push('No action items came out of this one.');
  }
  parts.push('Reply if I missed anything.', d.host);
  return { subject: `Notes from ${d.meetingName}`, body: parts.join('\n\n') };
}

/** "a, b and c" */
export function joinAnd(xs: ReadonlyArray<string>): string {
  if (xs.length <= 1) return xs[0] ?? '';
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

const sentence = (s: string): string => s.trim().replace(/[.!?]+$/, '');

export function decisionLogDraft(d: DraftInput): Draft {
  const subject = `Decisions from ${d.meetingName}`;
  if (!d.decisions.length) return { subject, body: `No decisions were recorded in ${d.meetingName} on ${d.dayLabel}.` };
  const settled = joinAnd(d.decisions.map((x) => sentence(x.text).replace(/^./, (c) => c.toLowerCase())));
  const open = d.actions.filter((a) => !a.done);
  const follow = open.length
    ? ` To follow up, ${joinAnd(open.slice(0, 5).map((a) => `${a.owner ?? 'someone'} will ${sentence(a.text).replace(/^./, (c) => c.toLowerCase())}${a.due ? ` by ${d.dueLabel(a.due)}` : ''}`))}${open.length > 5 ? `, with ${open.length - 5} more open items` : ''}.`
    : '';
  return { subject, body: `In ${d.meetingName} on ${d.dayLabel}, the group decided: ${settled}.${follow}` };
}

export function agendaDraft(d: DraftInput): Draft {
  const open = d.actions.filter((a) => !a.done);
  const sections: string[] = [];
  if (open.length) {
    const groups = byOwner(open).map((g) => `   ${g.owner}\n${g.items.map((a) => `   ${itemLine(a, d)}`).join('\n')}`);
    sections.push(`1. Check in on open items\n${groups.join('\n')}`);
  } else {
    sections.push('1. Check in: every item from last time is done');
  }
  if (d.decisions.length) sections.push(`2. Confirm last time's decisions are holding\n${d.decisions.map((x) => `   - ${x.text}`).join('\n')}`);
  sections.push(`${sections.length + 1}. New topics`);
  sections.push(`${sections.length + 1}. Owners and dates for anything new`);
  return { subject: `Agenda: ${d.meetingName} follow-up`, body: `Agenda for the follow-up to ${d.meetingName} (${d.dayLabel})\n\n${sections.join('\n\n')}` };
}

export function templateDraft(kind: DraftKind, d: DraftInput): Draft {
  if (kind === 'decisions') return decisionLogDraft(d);
  if (kind === 'agenda') return agendaDraft(d);
  return followUpDraft(d);
}

export const FOLLOW_UP_LIMITS = { subject: 150, body: 20_000, to: 100 } as const;

export interface FollowUpBody { subject: string; body: string; to: string[] }

/** The host's edited follow-up, or what is wrong with it. */
export function checkFollowUp(v: unknown): FollowUpBody | string {
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : null) as Record<string, unknown> | null;
  if (!o) return 'Send the follow-up as an object';
  const subject = typeof o.subject === 'string' ? o.subject.replace(/[\r\n]+/g, ' ').trim() : '';
  const body = typeof o.body === 'string' ? o.body.replace(/\r\n/g, '\n') : '';
  if (subject.length > FOLLOW_UP_LIMITS.subject) return `The subject can be at most ${FOLLOW_UP_LIMITS.subject} characters`;
  if (body.length > FOLLOW_UP_LIMITS.body) return 'The email is too long';
  const to = Array.isArray(o.to) ? o.to.filter((x): x is string => typeof x === 'string' && /^[0-9a-f]{24}$/i.test(x)) : [];
  if (Array.isArray(o.to) && to.length !== o.to.length) return 'Recipients are picked from the people in the meeting';
  if (to.length > FOLLOW_UP_LIMITS.to) return 'Too many recipients';
  return { subject, body, to: [...new Set(to)] };
}
