import { POLL_LIMITS, castVote, leaderboard, makePoll, parsePollDraft, tallyPoll, type LeaderRow, type Poll, type PollKind, type PollResults, type PollStatus } from './polls';
import { DEFAULT_QA, askQuestion, canAsk, canModerate, mayPin, questionsFor, setAnswered, setStatus, toggleUpvote, type QaSettings, type Question, type QuestionView, type Role } from './questions';

/**
 * One session's audience interaction (polls + Q&A), server-authoritative.
 * Every request goes through `applyInteract` with the caller's role from the
 * session's access list, never from the payload. Pure; the socket handler
 * (socket/handlers/interactHandlers.ts) stores the result in the studio store.
 */

export type AirTarget = { kind: 'poll'; id: string } | { kind: 'question'; id: string };

export interface InteractState {
  polls: Poll[];
  questions: Question[];
  qa: QaSettings;
  /** "Now answering". */
  pinned: string | null;
  /** What is on the stream now. */
  air: AirTarget | null;
  /** Display names of voters and askers, for the leaderboard and the export. */
  names: Record<string, string>;
  rev: number;
}

export const emptyInteract = (): InteractState => ({ polls: [], questions: [], qa: { ...DEFAULT_QA }, pinned: null, air: null, names: {}, rev: 0 });

export type InteractAction =
  | { type: 'poll:create'; draft: unknown }
  | { type: 'poll:launch'; id: string }
  | { type: 'poll:close'; id: string }
  | { type: 'poll:delete'; id: string }
  | { type: 'poll:vote'; id: string; choice: unknown }
  | { type: 'air'; target: AirTarget | null }
  | { type: 'qa:ask'; text: unknown; anonymous: unknown }
  | { type: 'qa:upvote'; id: string }
  | { type: 'qa:status'; id: string; status: 'approved' | 'hidden' }
  | { type: 'qa:answered'; id: string; answered: boolean }
  | { type: 'qa:pin'; id: string | null }
  | { type: 'qa:settings'; anonymous?: boolean; moderate?: boolean; open?: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const idOf = (v: unknown): string | null => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : null);
const optBool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

function parseAir(raw: unknown): AirTarget | null | undefined {
  if (raw === null) return null;
  if (!isObj(raw)) return undefined;
  const id = idOf(raw.id);
  if (!id || (raw.kind !== 'poll' && raw.kind !== 'question')) return undefined;
  return { kind: raw.kind, id };
}

function parseWithId(type: string, raw: Record<string, unknown>, id: string): InteractAction | null {
  switch (type) {
    case 'poll:launch': case 'poll:close': case 'poll:delete': case 'qa:upvote':
      return { type, id };
    case 'poll:vote': return { type, id, choice: raw.choice };
    case 'qa:status': return raw.status === 'approved' || raw.status === 'hidden' ? { type, id, status: raw.status } : null;
    case 'qa:answered': return typeof raw.answered === 'boolean' ? { type, id, answered: raw.answered } : null;
    default: return null;
  }
}

/** Validates the shape of one request; content rules are applied by `applyInteract`. */
export function parseInteractAction(raw: unknown): InteractAction | null {
  if (!isObj(raw) || typeof raw.type !== 'string') return null;
  const type = raw.type;
  if (type === 'poll:create') return { type, draft: raw.draft };
  if (type === 'qa:ask') return { type, text: raw.text, anonymous: raw.anonymous };
  if (type === 'qa:settings') return { type, anonymous: optBool(raw.anonymous), moderate: optBool(raw.moderate), open: optBool(raw.open) };
  if (type === 'qa:pin') {
    if (raw.id === null) return { type, id: null };
    const id = idOf(raw.id);
    return id ? { type, id } : null;
  }
  if (type === 'air') {
    const target = parseAir(raw.target);
    return target === undefined ? null : { type, target };
  }
  const id = idOf(raw.id);
  return id ? parseWithId(type, raw, id) : null;
}

export interface Caller { role: Role; userId: string; name: string; now: number; newId: () => string }

export type Applied = { ok: true; state: InteractState; air: boolean } | { ok: false; message: string };

const CREW_ONLY: ReadonlySet<InteractAction['type']> = new Set(['poll:create', 'poll:launch', 'poll:close', 'poll:delete', 'air', 'qa:status', 'qa:answered', 'qa:pin', 'qa:settings']);

/** Is this action one only the host and producers may take? */
export const crewOnly = (a: InteractAction): boolean => CREW_ONLY.has(a.type);

const refuse = (message: string): Applied => ({ ok: false, message });
const touches = (s: InteractState, kind: AirTarget['kind'], id: string): boolean => s.air?.kind === kind && s.air.id === id;

function withPoll(s: InteractState, id: string, change: (p: Poll) => Poll | null): InteractState | null {
  const p = s.polls.find((x) => x.id === id);
  if (!p) return null;
  const next = change(p);
  return { ...s, polls: next ? s.polls.map((x) => (x.id === id ? next : x)) : s.polls.filter((x) => x.id !== id) };
}

function withQuestion(s: InteractState, id: string, change: (q: Question) => Question): InteractState | null {
  const q = s.questions.find((x) => x.id === id);
  return q ? { ...s, questions: s.questions.map((x) => (x.id === id ? change(q) : x)) } : null;
}

function setStatusOf(p: Poll, status: PollStatus, now: number): Poll {
  if (status === 'open') return { ...p, status, openedAt: now, closedAt: null };
  return { ...p, status, closedAt: now };
}

function applyPoll(s: InteractState, a: InteractAction, c: Caller): Applied {
  switch (a.type) {
    case 'poll:create': {
      if (s.polls.length >= POLL_LIMITS.polls) return refuse('This session has as many polls as it can hold. Delete one first.');
      const d = parsePollDraft(a.draft);
      if (!d.ok) return refuse(d.message);
      return { ok: true, state: { ...s, polls: [...s.polls, makePoll(d.value, c.now, c.newId)] }, air: false };
    }
    case 'poll:launch': {
      if (!s.polls.some((p) => p.id === a.id)) return refuse('That poll is gone.');
      // One poll open at a time: launching another closes the one running (Slido, Zoom webinars).
      const polls = s.polls.map((p) => (p.id === a.id ? setStatusOf(p, 'open', c.now) : p.status === 'open' ? setStatusOf(p, 'closed', c.now) : p));
      return { ok: true, state: { ...s, polls }, air: s.air?.kind === 'poll' };
    }
    case 'poll:close': {
      const next = withPoll(s, a.id, (p) => (p.status === 'open' ? setStatusOf(p, 'closed', c.now) : p));
      return next ? { ok: true, state: next, air: touches(s, 'poll', a.id) } : refuse('That poll is gone.');
    }
    case 'poll:delete': {
      const next = withPoll(s, a.id, () => null);
      if (!next) return refuse('That poll is gone.');
      const onAir = touches(s, 'poll', a.id);
      return { ok: true, state: onAir ? { ...next, air: null } : next, air: onAir };
    }
    case 'poll:vote': {
      const poll = s.polls.find((p) => p.id === a.id);
      if (!poll) return refuse('That poll is gone.');
      const voted = castVote(poll, c.userId, a.choice);
      if (!voted.ok) return refuse(voted.message);
      const state = { ...s, polls: s.polls.map((p) => (p.id === a.id ? voted.poll : p)), names: { ...s.names, [c.userId]: c.name } };
      return { ok: true, state, air: touches(s, 'poll', a.id) };
    }
    default: return refuse('Unknown request.');
  }
}

function applyAir(s: InteractState, target: AirTarget | null): Applied {
  if (target?.kind === 'poll') {
    const p = s.polls.find((x) => x.id === target.id);
    if (!p || p.status === 'draft') return refuse('Launch the poll before showing it on stream.');
  }
  if (target?.kind === 'question' && !mayPin(s.questions.find((q) => q.id === target.id))) return refuse('Approve the question before showing it on stream.');
  return { ok: true, state: { ...s, air: target }, air: true };
}

function applyQuestion(s: InteractState, a: InteractAction, c: Caller): Applied {
  const missing = refuse('That question is gone.');
  switch (a.type) {
    case 'qa:ask': {
      const asked = askQuestion(s.questions, s.qa, { authorId: c.userId, name: c.name, text: a.text, anonymous: a.anonymous, now: c.now, id: c.newId() }, canModerate(c.role));
      if (!asked.ok) return refuse(asked.message);
      return { ok: true, state: { ...s, questions: [...s.questions, asked.value], names: { ...s.names, [c.userId]: c.name } }, air: false };
    }
    case 'qa:upvote': {
      const q = s.questions.find((x) => x.id === a.id);
      if (!q) return missing;
      const up = toggleUpvote(q, c.userId);
      return up.ok ? { ok: true, state: { ...s, questions: s.questions.map((x) => (x.id === a.id ? up.value : x)) }, air: false } : refuse(up.message);
    }
    case 'qa:status': {
      const next = withQuestion(s, a.id, (q) => setStatus(q, a.status));
      if (!next) return missing;
      // A hidden question leaves "Now answering" and the stream at once.
      const off = a.status === 'hidden';
      const air = off && touches(s, 'question', a.id);
      return { ok: true, state: { ...next, pinned: off && s.pinned === a.id ? null : next.pinned, air: air ? null : next.air }, air };
    }
    case 'qa:answered': {
      const next = withQuestion(s, a.id, (q) => setAnswered(q, a.answered, c.now));
      return next ? { ok: true, state: next, air: false } : missing;
    }
    case 'qa:pin': {
      if (a.id !== null && !mayPin(s.questions.find((q) => q.id === a.id))) return refuse('Approve the question before pinning it.');
      // The card on air follows the pin; unpinning takes it off.
      const aired = s.air?.kind === 'question';
      return { ok: true, state: { ...s, pinned: a.id, air: aired ? (a.id ? { kind: 'question', id: a.id } : null) : s.air }, air: aired };
    }
    case 'qa:settings':
      return { ok: true, state: { ...s, qa: { anonymous: a.anonymous ?? s.qa.anonymous, moderate: a.moderate ?? s.qa.moderate, open: a.open ?? s.qa.open } }, air: false };
    default: return refuse('Unknown request.');
  }
}

/** One request by one caller. `air` says whether what is on the stream may have changed. */
export function applyInteract(s: InteractState, a: InteractAction, c: Caller): Applied {
  if (!canAsk(c.role) || !c.userId) return refuse('Join the session first.');
  if (crewOnly(a) && !canModerate(c.role)) return refuse('Only the host or a producer can do that.');
  const out = a.type === 'air' ? applyAir(s, a.target) : a.type.startsWith('poll:') ? applyPoll(s, a, c) : applyQuestion(s, a, c);
  return out.ok ? { ...out, state: { ...out.state, rev: s.rev + 1 } } : out;
}

export interface PollView {
  id: string; kind: PollKind; question: string; options: Array<{ id: string; label: string }>;
  quiz: boolean; status: PollStatus; showResults: boolean; openedAt: number | null;
  /** My own answer (option ids or words). */
  mine: string[] | null;
  /** Null when this viewer may not see results yet. */
  results: PollResults | null;
}

export interface InteractView {
  polls: PollView[];
  questions: QuestionView[];
  qa: QaSettings;
  air: AirTarget | null;
  leaderboard: LeaderRow[];
  rev: number;
}

/**
 * Results: the crew always; others once they voted on a poll that shares
 * results, or once it closed. The right answer of a quiz shows only after
 * it closes, so it cannot be copied.
 */
function pollFor(p: Poll, me: string, crew: boolean): PollView | null {
  if (!crew && p.status === 'draft') return null;
  const mine = p.votes[me] ?? null;
  const see = crew || p.status === 'closed' || (p.showResults && mine !== null);
  const raw = see ? tallyPoll(p) : null;
  const reveal = crew || p.status === 'closed';
  const results = raw && !reveal ? { ...raw, options: raw.options.map((o) => ({ ...o, correct: false })) } : raw;
  return { id: p.id, kind: p.kind, question: p.question, options: p.options, quiz: p.quiz, status: p.status, showResults: p.showResults, openedAt: p.openedAt, mine, results };
}

/** The copy one person receives. */
export function interactView(s: InteractState, viewer: { me: string; crew: boolean }): InteractView {
  return {
    polls: s.polls.map((p) => pollFor(p, viewer.me, viewer.crew)).filter((p): p is PollView => p !== null),
    questions: questionsFor(s.questions, s.pinned, viewer),
    qa: s.qa,
    air: s.air,
    leaderboard: leaderboard(s.polls, s.names),
    rev: s.rev,
  };
}

export type InteractAir =
  | { kind: 'poll'; id: string; question: string; pollKind: PollKind; status: PollStatus; quiz: boolean; voters: number; options: Array<{ label: string; votes: number; pct: number; correct: boolean }>; words: Array<{ text: string; count: number }> }
  | { kind: 'question'; id: string; text: string; name: string };

/**
 * The graphic the stream draws (frontend lib/stage/interactAir.ts). Viewers
 * see live results of an aired poll; a quiz's right answer only after it closes.
 */
export function airGraphic(s: InteractState): InteractAir | null {
  const air = s.air;
  if (!air) return null;
  if (air.kind === 'poll') {
    const p = s.polls.find((x) => x.id === air.id);
    if (!p || p.status === 'draft') return null;
    const r = tallyPoll(p);
    const reveal = p.status === 'closed';
    return {
      kind: 'poll', id: p.id, question: p.question, pollKind: p.kind, status: p.status, quiz: p.quiz, voters: r.voters,
      options: r.options.map((o) => ({ label: o.label, votes: o.votes, pct: o.pct, correct: reveal && o.correct })),
      words: r.words.slice(0, 15),
    };
  }
  const q = s.questions.find((x) => x.id === air.id);
  if (!q || q.status !== 'approved') return null;
  return { kind: 'question', id: q.id, text: q.text, name: q.anonymous ? '' : q.name };
}
