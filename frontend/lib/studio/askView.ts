/**
 * What the studio address shows someone with no seat after each answer from
 * Ask to join (components/studio/askToJoin/AskToJoin.tsx). Pure, so
 * __checks__/ask-view.check.mjs can run it.
 */

export type AskStatus = 'admitted' | 'waiting' | 'denied' | 'locked' | 'none' | 'unavailable' | 'needs-account' | 'full' | 'slow-down';
export interface AskAnswer { status?: AskStatus; recording?: boolean; message?: string }
export type AskView = 'idle' | 'asking' | 'waiting' | 'admitted' | 'denied' | 'lapsed' | 'unavailable' | 'needs-account' | 'busy';

/**
 * `wasWaiting`: they were waiting when this answer came. A lost connection
 * (status 0, no body) keeps them where they were; 'none' while waiting means
 * the ask lapsed (10 minutes), was turned off or the session ended.
 */
export function viewOfAnswer(a: { status: number; body: AskAnswer | null }, wasWaiting: boolean): AskView {
  const s = a.body?.status;
  if (s === 'admitted') return 'admitted';
  if (s === 'waiting') return 'waiting';
  if (s === 'denied') return 'denied';
  if (s === 'needs-account') return 'needs-account';
  if (s === 'unavailable' || s === 'locked') return 'unavailable';
  if (s === 'full' || s === 'slow-down' || a.status === 429) return 'busy';
  if (s === 'none') return wasWaiting ? 'lapsed' : 'idle';
  return wasWaiting ? 'waiting' : 'idle';
}
