/**
 * Attendee analytics for one webinar (tracker web-attendee-analytics): who
 * registered, who came live, who watched the replay, when each joined and
 * left, how long they watched, how many watched at once at the peak, and what
 * they did (chat, questions, upvotes, poll votes, raised hands), with one
 * simple engagement score. Research: Zoom's attendee report (join, leave,
 * time in session), Livestorm's registered vs attended vs replay split, and
 * Adobe Connect's per-person engagement score with the formula shown. Pure;
 * the service (services/webinarAnalytics.ts) reads the rows.
 */

export interface Actions { chat: number; questions: number; upvotes: number; votes: number; hands: number }

export interface AttendeeFacts extends Actions {
  id: string;
  name: string;
  email: string;
  registeredAt: number;
  liveSec: number;
  replaySec: number;
  /** First and last live heartbeat (ms), the join and leave times. */
  joinedAt: number | null;
  leftAt: number | null;
  replayFirstAt: number | null;
  /** The registration answers (shown with the row and in the CSV); absent in older callers. */
  answers?: Array<{ fieldId: string; label: string; value: string }>;
}

export interface AttendeeRow extends AttendeeFacts { attended: boolean; replay: boolean; score: number }

export interface Summary {
  registered: number;
  attended: number;
  replayViewers: number;
  /** Attended or watched the replay. */
  reached: number;
  /** Share of registrants who came live, 0..100. */
  attendanceRate: number;
  peak: number;
  peakAt: number | null;
  /** Average live minutes of those who attended. */
  avgLiveMinutes: number;
  showMinutes: number;
  totals: Actions;
  /** Average score of those who attended or watched the replay. */
  avgScore: number;
}

/** The score's parts, shown under the table so the number is never a black box. */
export const SCORE = {
  watchPoints: 60,
  replayWeight: 0.5,
  pointsPerAction: 5,
  actionPoints: 40,
} as const;

export const SCORE_EXPLAINED = `Up to ${SCORE.watchPoints} points for watching: the share of the live show watched (replay minutes count half). `
  + `Up to ${SCORE.actionPoints} points for taking part: ${SCORE.pointsPerAction} for each chat message, question, upvote, poll vote or raised hand.`;

export const actionsOf = (a: Actions): number => a.chat + a.questions + a.upvotes + a.votes + a.hands;

/** 0..100. Someone who never watched and never took part scores 0. */
export function engagementScore(f: Pick<AttendeeFacts, 'liveSec' | 'replaySec'> & Actions, showSec: number): number {
  const watched = f.liveSec + f.replaySec * SCORE.replayWeight;
  const share = showSec > 0 ? Math.min(1, watched / showSec) : 0;
  const watch = SCORE.watchPoints * share;
  const part = Math.min(SCORE.actionPoints, SCORE.pointsPerAction * actionsOf(f));
  return Math.round(watch + part);
}

export const attendedLive = (f: Pick<AttendeeFacts, 'liveSec' | 'joinedAt'>): boolean => f.liveSec > 0 || f.joinedAt !== null;

export function rowsOf(facts: AttendeeFacts[], showSec: number): AttendeeRow[] {
  return facts
    .map((f) => ({ ...f, attended: attendedLive(f), replay: f.replaySec > 0, score: engagementScore(f, showSec) }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

/**
 * Most people watching live at once, from join and leave times, when the
 * stream's own viewer recap has no number (one person's stretch counts from
 * their first to their last heartbeat).
 */
export function peakFromStretches(stretches: Array<{ from: number; to: number }>): { peak: number; at: number | null } {
  const edges: Array<[number, number]> = [];
  for (const s of stretches) if (s.to >= s.from) edges.push([s.from, 1], [s.to + 1, -1]);
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0; let peak = 0; let at: number | null = null;
  for (const [t, d] of edges) { now += d; if (now > peak) { peak = now; at = t; } }
  return { peak, at };
}

const zero = (): Actions => ({ chat: 0, questions: 0, upvotes: 0, votes: 0, hands: 0 });

export function summaryOf(rows: AttendeeRow[], o: { showSec: number; peak: number; peakAt: number | null }): Summary {
  const attended = rows.filter((r) => r.attended);
  const reached = rows.filter((r) => r.attended || r.replay);
  const totals = zero();
  for (const r of rows) for (const k of Object.keys(totals) as Array<keyof Actions>) totals[k] += r[k];
  const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  return {
    registered: rows.length,
    attended: attended.length,
    replayViewers: rows.filter((r) => r.replay).length,
    reached: reached.length,
    attendanceRate: rows.length ? Math.round((attended.length / rows.length) * 100) : 0,
    peak: o.peak,
    peakAt: o.peakAt,
    avgLiveMinutes: Math.round(avg(attended.map((r) => r.liveSec / 60)) * 10) / 10,
    showMinutes: Math.round(o.showSec / 60),
    totals,
    avgScore: Math.round(avg(reached.map((r) => r.score))),
  };
}

/** One registrant's interaction counts in a session's polls and Q&A, by their attendee key (`reg-<id>`). */
export function interactCounts(state: {
  questions: Array<{ authorId: string; upvoters: string[] }>;
  polls: Array<{ votes: Record<string, unknown> }>;
}): Map<string, Pick<Actions, 'questions' | 'upvotes' | 'votes'>> {
  const out = new Map<string, Pick<Actions, 'questions' | 'upvotes' | 'votes'>>();
  const get = (k: string) => { let v = out.get(k); if (!v) { v = { questions: 0, upvotes: 0, votes: 0 }; out.set(k, v); } return v; };
  for (const q of state.questions) {
    get(q.authorId).questions++;
    for (const u of q.upvoters) get(u).upvotes++;
  }
  for (const p of state.polls) for (const k of Object.keys(p.votes)) get(k).votes++;
  return out;
}
