import { tallyPoll, type PollResults } from './polls';
import { interactView, type InteractAction, type InteractState, type InteractView } from './interactState';

/**
 * What the view-only audience receives of the studio's polls and Q&A. One
 * copy for the whole room (no per-person view, so a thousand watchers cost
 * one computation per change): approved questions, launched polls, and the
 * running tally of polls that share results, which each page shows only once
 * that person voted (it remembers its own votes). A quiz's right answer is
 * left out until the poll closes, exactly as for guests in the studio.
 */

export interface AudienceInteract extends InteractView {
  /** Poll id -> tally, for polls whose results voters may see. */
  tallies: Record<string, PollResults>;
}

export function audienceInteract(state: InteractState): AudienceInteract {
  const view = interactView(state, { me: '', crew: false });
  const tallies: Record<string, PollResults> = {};
  for (const p of state.polls) {
    if (p.status === 'draft' || (!p.showResults && p.status !== 'closed')) continue;
    const r = tallyPoll(p);
    tallies[p.id] = p.status === 'closed' ? r : { ...r, options: r.options.map((o) => ({ ...o, correct: false })) };
  }
  // The leaderboard names people in the studio and the audience; the room does not need it.
  return { ...view, leaderboard: [], tallies };
}

/** The only poll and Q&A requests an attendee may send. */
export function attendeeMay(a: InteractAction): boolean {
  return a.type === 'qa:ask' || a.type === 'qa:upvote' || a.type === 'poll:vote';
}
