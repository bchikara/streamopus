/**
 * What the studio address shows someone with no seat after each answer from
 * Ask to join (components/studio/askToJoin/AskToJoin.tsx). Pure, so
 * __checks__/ask-view.check.mjs can run it.
 *
 * The server answers every ask alike (backend services/askToJoin.ts): 'waiting'
 * until the ask expires (10 minutes), unless the host really decides. So there
 * is no "you can't ask here" state: the page never learns whether the address
 * is a real, open session.
 */

export type AskStatus = 'admitted' | 'waiting' | 'denied' | 'expired' | 'none' | 'needs-account' | 'slow-down';
export interface AskAnswer { status?: AskStatus; message?: string }
export type AskView = 'idle' | 'asking' | 'waiting' | 'admitted' | 'denied' | 'lapsed' | 'needs-account' | 'busy';

/**
 * `wasWaiting`: they were waiting when this answer came. A lost connection
 * (status 0, no body) keeps them where they were; 'none' while waiting means
 * the ask was withdrawn elsewhere.
 */
export function viewOfAnswer(a: { status: number; body: AskAnswer | null }, wasWaiting: boolean): AskView {
  const s = a.body?.status;
  if (s === 'admitted') return 'admitted';
  if (s === 'waiting') return 'waiting';
  if (s === 'denied') return 'denied';
  if (s === 'expired') return 'lapsed';
  if (s === 'needs-account') return 'needs-account';
  if (s === 'slow-down' || a.status === 429) return 'busy';
  if (s === 'none') return wasWaiting ? 'lapsed' : 'idle';
  return wasWaiting ? 'waiting' : 'idle';
}
