/**
 * Polls and Q&A as the studio receives them (backend utils/interactState.ts
 * interactView, socket `interact-state`). The server already decided what
 * this person may see; this only checks the shape and answers small
 * questions the panels ask.
 */

export type PollKind = 'single' | 'multi' | 'words';
export type PollStatus = 'draft' | 'open' | 'closed';

export interface OptionResult { id: string; label: string; votes: number; pct: number; correct: boolean }
export interface PollResults { voters: number; options: OptionResult[]; words: Array<{ text: string; count: number }> }

export interface PollView {
  id: string; kind: PollKind; question: string; options: Array<{ id: string; label: string }>;
  quiz: boolean; status: PollStatus; showResults: boolean; openedAt: number | null;
  mine: string[] | null; results: PollResults | null;
}

export type QuestionStatus = 'pending' | 'approved' | 'hidden';
export interface QuestionView {
  id: string; text: string; name: string; anonymous: boolean; at: number; votes: number;
  status: QuestionStatus; answered: boolean; pinned: boolean; mine: boolean; upvoted: boolean;
}

export interface QaSettings { anonymous: boolean; moderate: boolean; open: boolean }
export type AirTarget = { kind: 'poll' | 'question'; id: string };
export interface LeaderRow { userId: string; name: string; score: number; answered: number }

export interface InteractView {
  sessionId: string;
  polls: PollView[];
  questions: QuestionView[];
  qa: QaSettings;
  air: AirTarget | null;
  leaderboard: LeaderRow[];
  rev: number;
}

/** A request to the server (backend parseInteractAction). */
export type InteractAction =
  | { type: 'poll:create'; draft: { kind: PollKind; question: string; options: string[]; quiz: boolean; correct: number[]; showResults: boolean } }
  | { type: 'poll:launch' | 'poll:close' | 'poll:delete' | 'qa:upvote'; id: string }
  | { type: 'poll:vote'; id: string; choice: string[] }
  | { type: 'air'; target: AirTarget | null }
  | { type: 'qa:ask'; text: string; anonymous: boolean }
  | { type: 'qa:status'; id: string; status: 'approved' | 'hidden' }
  | { type: 'qa:answered'; id: string; answered: boolean }
  | { type: 'qa:pin'; id: string | null }
  | { type: 'qa:settings'; anonymous?: boolean; moderate?: boolean; open?: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function readInteract(raw: unknown): InteractView | null {
  if (!isObj(raw) || typeof raw.sessionId !== 'string' || !Array.isArray(raw.polls) || !Array.isArray(raw.questions) || !isObj(raw.qa)) return null;
  return raw as unknown as InteractView;
}

/** The poll people can vote on now (one at a time). */
export const openPoll = (v: InteractView | null): PollView | null => v?.polls.find((p) => p.status === 'open') ?? null;

/** Something waits for this participant: an open poll they have not answered. Drives the tab badge. */
export const needsMe = (v: InteractView | null): boolean => {
  const p = openPoll(v);
  return Boolean(p && !p.mine);
};

/** Questions waiting for the host or a producer to approve (crew only receive these). */
export const waitingCount = (v: InteractView | null): number => v?.questions.filter((q) => q.status === 'pending').length ?? 0;

export const isOnAir = (v: InteractView | null, kind: AirTarget['kind'], id: string): boolean => v?.air?.kind === kind && v.air.id === id;

/** "1 vote", "3 votes". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The composer's draft is ready to send: a question, and two different answers unless it is a word cloud. */
export function draftReady(kind: PollKind, question: string, options: string[], quiz: boolean, correct: number[]): boolean {
  if (!question.trim()) return false;
  if (kind === 'words') return true;
  const filled = options.map((o) => o.trim().toLowerCase()).filter(Boolean);
  if (filled.length < 2 || new Set(filled).size !== filled.length) return false;
  if (!quiz) return true;
  const valid = correct.filter((i) => options[i]?.trim());
  return kind === 'single' ? valid.length === 1 : valid.length > 0;
}
