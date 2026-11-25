import { cleanLine } from './polls';

/**
 * Audience Q&A in the studio (Slido Q&A, Zoom webinar Q&A, StreamYard's
 * "show comment on stream"): people in the room ask, upvote others' questions,
 * the host or a producer approves or hides them, marks them answered, and pins
 * one as "Now answering", which can be put on air as a lower-third card.
 * Pure: the clock and ids come from the caller.
 */

export type QuestionStatus = 'pending' | 'approved' | 'hidden';

export interface Question {
  id: string;
  text: string;
  /** Kept on the server (rate limits, "mine"); never sent to anyone else. */
  authorId: string;
  /** The name shown, or '' when asked anonymously. */
  name: string;
  anonymous: boolean;
  at: number;
  upvoters: string[];
  status: QuestionStatus;
  answered: boolean;
  answeredAt: number | null;
}

export interface QaSettings {
  /** Questions may be asked without a name. */
  anonymous: boolean;
  /** New questions wait for the host or a producer before the room sees them. */
  moderate: boolean;
  /** Questions are being taken. */
  open: boolean;
}

export const DEFAULT_QA: QaSettings = { anonymous: false, moderate: false, open: true };

export const QA_LIMITS = { text: 300, minText: 3, questions: 500, perPersonOpen: 10 } as const;

export type Role = 'host' | 'producer' | 'guest' | null;

/** Approving, hiding, answering, pinning and settings belong to the people running the show. */
export const canModerate = (role: Role): boolean => role === 'host' || role === 'producer';
/** Anyone in the session may ask and upvote. */
export const canAsk = (role: Role): boolean => role !== null;

type Result<T> = { ok: true; value: T } | { ok: false; message: string };

export interface AskInput { authorId: string; name: string; text: unknown; anonymous: unknown; now: number; id: string }

export function askQuestion(list: Question[], qa: QaSettings, input: AskInput, autoApprove: boolean): Result<Question> {
  if (!qa.open) return { ok: false, message: 'Questions are closed right now.' };
  const text = cleanLine(input.text, QA_LIMITS.text);
  if (text.length < QA_LIMITS.minText) return { ok: false, message: 'Write a question first.' };
  if (list.length >= QA_LIMITS.questions) return { ok: false, message: 'This session has taken as many questions as it can.' };
  const waiting = list.filter((q) => q.authorId === input.authorId && !q.answered && q.status !== 'hidden').length;
  if (waiting >= QA_LIMITS.perPersonOpen) return { ok: false, message: 'Wait for some of your questions to be answered first.' };
  const anonymous = input.anonymous === true;
  if (anonymous && !qa.anonymous) return { ok: false, message: 'The host asks for names on questions.' };
  return {
    ok: true,
    value: {
      id: input.id, text, authorId: input.authorId, name: anonymous ? '' : cleanLine(input.name, 60) || 'Guest', anonymous,
      at: input.now, upvoters: [], status: qa.moderate && !autoApprove ? 'pending' : 'approved', answered: false, answeredAt: null,
    },
  };
}

/** Add or take back one upvote. Your own question, and ones the room cannot see, cannot be upvoted. */
export function toggleUpvote(q: Question, userId: string): Result<Question> {
  if (q.status !== 'approved') return { ok: false, message: 'That question is not up yet.' };
  if (q.authorId === userId) return { ok: false, message: 'You cannot upvote your own question.' };
  const has = q.upvoters.includes(userId);
  return { ok: true, value: { ...q, upvoters: has ? q.upvoters.filter((u) => u !== userId) : [...q.upvoters, userId] } };
}

export function setStatus(q: Question, status: QuestionStatus): Question {
  return { ...q, status };
}

export function setAnswered(q: Question, answered: boolean, now: number): Question {
  return { ...q, answered, answeredAt: answered ? now : null };
}

/**
 * The order everyone reads: the pinned question first, then open questions by
 * most upvotes (oldest first on a tie, so early askers are not buried), then
 * answered ones, most recently answered first.
 */
export function orderQuestions(list: Question[], pinned: string | null): Question[] {
  const rank = (q: Question) => (q.id === pinned ? 0 : q.answered ? 2 : 1);
  return [...list].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    if (a.answered && b.answered) return (b.answeredAt ?? 0) - (a.answeredAt ?? 0);
    return b.upvoters.length - a.upvoters.length || a.at - b.at;
  });
}

export interface QuestionView {
  id: string;
  text: string;
  name: string;
  anonymous: boolean;
  at: number;
  votes: number;
  status: QuestionStatus;
  answered: boolean;
  pinned: boolean;
  mine: boolean;
  upvoted: boolean;
}

/**
 * What one person sees. The crew see everything, hidden and waiting ones
 * included. Everyone else sees approved questions and their own waiting ones,
 * never hidden ones. Nobody gets an author id or a voter list.
 */
export function questionsFor(list: Question[], pinned: string | null, viewer: { me: string; crew: boolean }): QuestionView[] {
  const visible = list.filter((q) => viewer.crew || q.status === 'approved' || (q.status === 'pending' && q.authorId === viewer.me));
  return orderQuestions(visible, pinned).map((q) => ({
    id: q.id, text: q.text, name: q.anonymous ? '' : q.name, anonymous: q.anonymous, at: q.at,
    votes: q.upvoters.length, status: q.status, answered: q.answered, pinned: q.id === pinned,
    mine: q.authorId === viewer.me, upvoted: q.upvoters.includes(viewer.me),
  }));
}

/** Pinning works only on a question the room can see. */
export function mayPin(q: Question | undefined): boolean {
  return Boolean(q && q.status === 'approved');
}

/**
 * Sliding-window limit: the stamps to keep when one more is allowed, or null
 * when `burst` already happened inside `windowMs`.
 */
export function allowBurst(stamps: ReadonlyArray<number>, now: number, burst: number, windowMs: number): number[] | null {
  const recent = stamps.filter((t) => now - t < windowMs);
  if (recent.length >= burst) return null;
  return [...recent, now];
}
