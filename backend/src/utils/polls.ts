/**
 * Live polls in the studio (Slido, StreamYard's and Restream's polls, Zoom
 * webinar polls): multiple choice with one answer or several, and a word
 * cloud. The host or a producer writes a poll, launches it, closes it; people
 * in the room vote once each and may change their vote while it is open.
 * A quiz poll has right answers and scores a leaderboard. Pure: the caller
 * passes the clock and new ids. Mirrored for display in frontend
 * lib/studio/interact.ts.
 */

export type PollKind = 'single' | 'multi' | 'words';
export type PollStatus = 'draft' | 'open' | 'closed';

export interface PollOption { id: string; label: string }

export interface Poll {
  id: string;
  kind: PollKind;
  question: string;
  options: PollOption[];
  /** Quiz mode: `correct` holds the right option ids, scored when the poll closes. */
  quiz: boolean;
  correct: string[];
  /** Voters see the live results after voting (the crew always do). */
  showResults: boolean;
  status: PollStatus;
  createdAt: number;
  openedAt: number | null;
  closedAt: number | null;
  /** One entry per voter: option ids, or normalised words for a word cloud. Never sent to the room. */
  votes: Record<string, string[]>;
}

export const POLL_LIMITS = {
  question: 200, option: 80, minOptions: 2, maxOptions: 10,
  word: 30, wordsPerVoter: 3, cloudWords: 24, polls: 50,
} as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One line of plain text: control characters and runs of spaces collapse, then capped. */
export function cleanLine(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * One word-cloud entry as it is counted: Unicode-normalised, lower case,
 * quotes and punctuation trimmed from both ends, inner spaces collapsed.
 * "  Pizza! " and "pizza" are the same entry. Empty means refused.
 */
export function normalizeWord(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const flat = raw.normalize('NFKC').toLowerCase().replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const trimmed = flat.replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '');
  return trimmed.slice(0, POLL_LIMITS.word).trim();
}

/** A voter's word-cloud answer: one to three different words, or null when none is usable. */
export function normalizeWords(raw: unknown): string[] | null {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const out: string[] = [];
  for (const w of list.slice(0, 10)) {
    const n = normalizeWord(w);
    if (n && !out.includes(n)) out.push(n);
    if (out.length === POLL_LIMITS.wordsPerVoter) break;
  }
  return out.length ? out : null;
}

export interface PollDraft { kind: PollKind; question: string; options: string[]; quiz: boolean; correct: number[]; showResults: boolean }

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

function parseOptions(raw: unknown): Parsed<string[]> {
  if (!Array.isArray(raw)) return { ok: false, message: 'Add the answers people can pick.' };
  const options = raw.map((o) => cleanLine(o, POLL_LIMITS.option)).filter(Boolean);
  if (options.length < POLL_LIMITS.minOptions) return { ok: false, message: 'Add at least two answers.' };
  if (options.length > POLL_LIMITS.maxOptions) return { ok: false, message: `A poll has at most ${POLL_LIMITS.maxOptions} answers.` };
  const seen = new Set(options.map((o) => o.toLowerCase()));
  if (seen.size !== options.length) return { ok: false, message: 'Two answers are the same.' };
  return { ok: true, value: options };
}

/** A new poll from the composer. Word clouds have no options and cannot be a quiz. */
export function parsePollDraft(raw: unknown): Parsed<PollDraft> {
  if (!isObj(raw)) return { ok: false, message: 'Write a poll first.' };
  const kind: PollKind | null = raw.kind === 'single' || raw.kind === 'multi' || raw.kind === 'words' ? raw.kind : null;
  if (!kind) return { ok: false, message: 'Pick the kind of poll.' };
  const question = cleanLine(raw.question, POLL_LIMITS.question);
  if (!question) return { ok: false, message: 'Write the question first.' };
  const showResults = raw.showResults !== false;
  if (kind === 'words') return { ok: true, value: { kind, question, options: [], quiz: false, correct: [], showResults } };
  const options = parseOptions(raw.options);
  if (!options.ok) return options;
  const quiz = raw.quiz === true;
  const correct = quiz && Array.isArray(raw.correct)
    ? Array.from(new Set(raw.correct.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < options.value.length)))
    : [];
  if (quiz && correct.length === 0) return { ok: false, message: 'Mark the right answer for the quiz.' };
  if (quiz && kind === 'single' && correct.length !== 1) return { ok: false, message: 'A one-answer quiz has exactly one right answer.' };
  return { ok: true, value: { kind, question, options: options.value, quiz, correct, showResults } };
}

/** The stored poll for a parsed draft; `newId` gives unique ids. */
export function makePoll(d: PollDraft, now: number, newId: () => string): Poll {
  const options = d.options.map((label) => ({ id: newId(), label }));
  return {
    id: newId(), kind: d.kind, question: d.question, options,
    quiz: d.quiz, correct: d.correct.map((i) => options[i].id), showResults: d.showResults,
    status: 'draft', createdAt: now, openedAt: null, closedAt: null, votes: {},
  };
}

/** A vote as the poll counts it, or why it is refused. Changing a vote replaces the old one. */
export function readChoice(poll: Poll, choice: unknown): Parsed<string[]> {
  if (poll.kind === 'words') {
    const words = normalizeWords(choice);
    return words ? { ok: true, value: words } : { ok: false, message: 'Type a word or two.' };
  }
  const ids = Array.isArray(choice) ? choice : [choice];
  const valid = new Set(poll.options.map((o) => o.id));
  if (ids.length === 0 || !ids.every((x) => typeof x === 'string' && valid.has(x))) return { ok: false, message: 'Pick one of the answers.' };
  const picked = Array.from(new Set(ids as string[]));
  if (poll.kind === 'single' && picked.length !== 1) return { ok: false, message: 'Pick one answer.' };
  return { ok: true, value: picked };
}

export function castVote(poll: Poll, userId: string, choice: unknown): { ok: true; poll: Poll } | { ok: false; message: string } {
  if (poll.status !== 'open') return { ok: false, message: poll.status === 'closed' ? 'This poll has closed.' : 'This poll has not started.' };
  if (!userId) return { ok: false, message: 'Join the studio to vote.' };
  const read = readChoice(poll, choice);
  if (!read.ok) return read;
  return { ok: true, poll: { ...poll, votes: { ...poll.votes, [userId]: read.value } } };
}

export interface OptionResult { id: string; label: string; votes: number; pct: number; correct: boolean }
export interface WordResult { text: string; count: number }
export interface PollResults { voters: number; options: OptionResult[]; words: WordResult[] }

/** Whole percent of the voters who picked it (multiple answers can add up past 100). */
const pctOf = (n: number, total: number): number => (total > 0 ? Math.round((n / total) * 100) : 0);

/** The poll's tally: per option (percent of voters) or the most named words, most first. */
export function tallyPoll(poll: Poll): PollResults {
  const ballots = Object.values(poll.votes);
  const voters = ballots.length;
  if (poll.kind === 'words') {
    const counts = new Map<string, number>();
    for (const words of ballots) for (const w of new Set(words)) counts.set(w, (counts.get(w) ?? 0) + 1);
    const words = Array.from(counts, ([text, count]) => ({ text, count }))
      .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
      .slice(0, POLL_LIMITS.cloudWords);
    return { voters, options: [], words };
  }
  const options = poll.options.map((o) => {
    const votes = ballots.filter((b) => b.includes(o.id)).length;
    return { id: o.id, label: o.label, votes, pct: pctOf(votes, voters), correct: poll.correct.includes(o.id) };
  });
  return { voters, options, words: [] };
}

/** Did this ballot get the quiz right? Several right answers must all be picked, and nothing else. */
export function ballotCorrect(poll: Poll, ballot: string[] | undefined): boolean {
  if (!poll.quiz || !ballot || ballot.length !== poll.correct.length) return false;
  return ballot.every((id) => poll.correct.includes(id));
}

export interface LeaderRow { userId: string; name: string; score: number; answered: number }

/** Points over every closed quiz poll: one per right answer. Ties share the order by name. */
export function leaderboard(polls: Poll[], names: Record<string, string>, limit = 10): LeaderRow[] {
  const rows = new Map<string, LeaderRow>();
  for (const poll of polls) {
    if (!poll.quiz || poll.status !== 'closed') continue;
    for (const [userId, ballot] of Object.entries(poll.votes)) {
      const row = rows.get(userId) ?? { userId, name: names[userId] || 'Someone', score: 0, answered: 0 };
      row.answered += 1;
      if (ballotCorrect(poll, ballot)) row.score += 1;
      rows.set(userId, row);
    }
  }
  return Array.from(rows.values()).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
