/**
 * What the join page offers, given the link and who the browser is signed in
 * as. Sign-in is per browser profile, so entering through a link must never
 * switch accounts silently: the host opening their own guest link is told to
 * use a private window, and the producer link asks for a real Cue account.
 */

export interface JoinViewer {
  readonly name: string;
  /** Their seat on this session already; null when they have none. */
  readonly role: 'host' | 'producer' | 'guest' | null;
  /** An account-free guest identity made by an earlier join. */
  readonly guestAccount: boolean;
}

export type JoinMode =
  | { kind: 'producer-sign-in'; guestName: string | null }
  | { kind: 'already-crew'; role: 'host' | 'producer'; name: string }
  | { kind: 'member' }
  | { kind: 'guest' };

export function joinMode(asProducer: boolean, signedIn: boolean, viewer: JoinViewer | null): JoinMode {
  if (signedIn && viewer?.role === 'host') return { kind: 'already-crew', role: 'host', name: viewer.name };
  if (signedIn && viewer?.role === 'producer' && !asProducer) return { kind: 'already-crew', role: 'producer', name: viewer.name };
  if (asProducer && (!signedIn || viewer?.guestAccount)) return { kind: 'producer-sign-in', guestName: signedIn && viewer ? viewer.name : null };
  return signedIn ? { kind: 'member' } : { kind: 'guest' };
}
