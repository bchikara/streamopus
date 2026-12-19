import type { InteractView, PollResults, PollView, QuestionView } from '@/lib/studio/interact';

/**
 * The view-only audience on a webinar watch page (backend
 * utils/audienceRules.ts, socket/handlers/audienceHandlers.ts): the player's
 * states, the chat list, and the shared polls/Q&A copy made personal from
 * what this page remembers (its own votes, upvotes and questions). Pure.
 */

/** `badge`: a member's tier name (backend services/money/memberAccess.ts), shown beside the name like YouTube's member badge. */
export interface ChatLine { id: string; name: string; text: string; at: number; badge?: string }
export type InviteState = 'none' | 'open' | 'used' | 'expired';
export interface AudienceMe { muted: boolean; hand: boolean; invite: InviteState }

/** The server's one copy for the whole audience (backend utils/audienceView.ts). */
export interface AudienceInteract extends Omit<InteractView, 'sessionId'> { tallies: Record<string, PollResults> }

export interface Mine { votes: Record<string, string[]>; upvoted: ReadonlySet<string>; asked: ReadonlySet<string> }

export const CHAT_KEEP = 200;

/** Adds a line once (a reconnect replays history), oldest first, the newest CHAT_KEEP kept. */
export function mergeChat(list: ChatLine[], add: ChatLine[]): ChatLine[] {
  const seen = new Set(list.map((l) => l.id));
  const fresh = add.filter((l) => !seen.has(l.id));
  if (!fresh.length) return list;
  return [...list, ...fresh].sort((a, b) => a.at - b.at).slice(-CHAT_KEEP);
}

export const dropLine = (list: ChatLine[], id: string): ChatLine[] => list.filter((l) => l.id !== id);

/**
 * The studio's poll and Q&A cards read a personal view: results show once
 * this person voted on a poll that shares them (or it closed), as in the studio.
 */
export function personalView(raw: AudienceInteract, mine: Mine, sessionId: string): InteractView {
  const polls: PollView[] = raw.polls.map((p) => {
    const voted = mine.votes[p.id] ?? null;
    const tally = raw.tallies[p.id] ?? null;
    const see = p.status === 'closed' || (p.showResults && voted !== null);
    return { ...p, mine: voted, results: see ? tally : null };
  });
  const questions: QuestionView[] = raw.questions.map((q) => ({ ...q, mine: mine.asked.has(q.id), upvoted: mine.upvoted.has(q.id) }));
  return { sessionId, polls, questions, qa: raw.qa, air: raw.air, leaderboard: [], rev: raw.rev };
}

export function readAudienceInteract(raw: unknown): AudienceInteract | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<AudienceInteract>;
  if (!Array.isArray(r.polls) || !Array.isArray(r.questions) || !r.qa || typeof r.tallies !== 'object' || r.tallies === null) return null;
  return r as AudienceInteract;
}

/**
 * The player, YouTube Live / Twitch style: a slate in the frame while the
 * stream has not started or the room is full, a quiet "Reconnecting" over the
 * last frame when it stalls (never a modal), and the end slate with the
 * replay when the show is over.
 */
export type PlayerPhase = 'waiting' | 'full' | 'connecting' | 'playing' | 'stalled' | 'ended' | 'off';

export type PlayerEvent =
  | { type: 'refused'; waiting: 'not-live' | 'full' | 'off' }
  | { type: 'admitted' }
  | { type: 'playing' }
  | { type: 'stall' }
  | { type: 'ended' };

export function nextPhase(cur: PlayerPhase, e: PlayerEvent): PlayerPhase {
  switch (e.type) {
    case 'refused': return e.waiting === 'full' ? 'full' : e.waiting === 'off' ? 'off' : 'waiting';
    case 'admitted': return cur === 'playing' ? cur : 'connecting';
    case 'playing': return cur === 'ended' ? cur : 'playing';
    // A stall before the first picture is still "starting".
    case 'stall': return cur === 'playing' ? 'stalled' : cur === 'stalled' ? cur : cur === 'ended' ? cur : 'connecting';
    case 'ended': return 'ended';
    default: return cur;
  }
}

/** Seconds before trying again: quick at first, then every 15 s; a full room checks every 20 s. */
export function retryDelayMs(phase: PlayerPhase, attempt: number): number {
  if (phase === 'full') return 20_000;
  if (phase === 'waiting') return 10_000;
  return Math.min(15_000, 2_000 * 2 ** Math.max(0, attempt));
}

export function slateCopy(phase: PlayerPhase): { title: string; body: string } | null {
  switch (phase) {
    case 'waiting': return { title: 'The stream is starting soon', body: 'Stay on this page. The show plays here by itself the moment it starts.' };
    case 'full': return { title: 'This show is full right now', body: 'You are next in line. We check for a free seat every few seconds and start the show for you.' };
    case 'connecting': return { title: 'Starting the stream', body: 'One moment.' };
    case 'ended': return { title: 'The stream has ended', body: 'Thanks for watching.' };
    case 'off': return { title: 'The stream is not on this page', body: 'The host is streaming somewhere else. Check your email for the link.' };
    default: return null;
  }
}
