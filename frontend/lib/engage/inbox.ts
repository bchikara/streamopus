/**
 * Pure helpers for the comment inbox (Publish > Comments): the groups, the
 * words for each category and state, and where the selection goes after a
 * comment leaves the list (Superhuman: the next one down, else the one above).
 * Kept free of React so the check can pin them.
 */

export const FILTERS = ['todo', 'questions', 'praise', 'attention', 'hidden', 'done'] as const;
export type InboxFilter = (typeof FILTERS)[number];

export const FILTER_LABEL: Record<InboxFilter, string> = {
  todo: 'To answer', questions: 'Questions', praise: 'Kind words', attention: 'Needs a look', hidden: 'Spam', done: 'Done',
};

export const FILTER_EMPTY: Record<InboxFilter, string> = {
  todo: 'All caught up. New comments on your posts show up here.',
  questions: 'No questions waiting.',
  praise: 'No kind words waiting. Turn on autopilot to thank people for you.',
  attention: 'Nothing needs a look.',
  hidden: 'No spam caught.',
  done: 'Nothing answered yet.',
};

export const isFilter = (v: unknown): v is InboxFilter => typeof v === 'string' && (FILTERS as readonly string[]).includes(v);

type Category = 'question' | 'praise' | 'spam' | 'abuse' | 'negative' | 'sensitive' | 'other';

export const CATEGORY_LABEL: Record<Category, string> = {
  question: 'Question', praise: 'Kind words', spam: 'Spam', abuse: 'Abusive', negative: 'Unhappy', sensitive: 'Sensitive', other: 'Comment',
};

/** Red only for abuse; everything else is a calm chip. */
export const categoryTone = (c: Category): 'alert' | 'quiet' | 'lime' => (c === 'abuse' ? 'alert' : c === 'praise' ? 'lime' : 'quiet');

interface Stateful { status: string; reply?: { by: string }; sendError?: string; hiddenOnPlatform?: boolean }

/** One line on where a comment stands, or '' when it is simply waiting. */
export function stateLine(c: Stateful): string {
  switch (c.status) {
    case 'sending': return 'Sending your reply.';
    case 'sent': return c.reply?.by === 'autopilot' ? 'Answered by autopilot.' : 'Answered from Cue.';
    case 'answered': return 'You answered it on the platform.';
    case 'hidden': return c.hiddenOnPlatform ? 'Hidden here and held for review on the platform.' : 'Hidden here. Still visible on the platform.';
    case 'escalated': return 'Flagged. Your team owners and admins were told.';
    case 'done': return 'Marked done without a reply.';
    default: return c.sendError ?? '';
  }
}

/** Whether a reply can be written and sent from the pane. */
export const canReply = (status: string): boolean => status === 'new' || status === 'escalated';

/** The comment to select after the one at `index` left a list that had `length` items. -1: none left. */
export function nextIndex(index: number, length: number): number {
  const left = length - 1;
  if (left <= 0) return -1;
  return Math.min(index, left - 1);
}

/** Short relative time: "just now", "5 min", "3 h", "2 d", then the date. */
export function shortAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Where autopilot stands for one account, in one line. */
export function autopilotLine(a: { on: boolean; dailyCap: number; sentToday: number }): string {
  if (!a.on) return 'Off. Every reply waits for you.';
  return `Thanks people for kind words, up to ${a.dailyCap} a day. ${a.sentToday} sent today.`;
}
