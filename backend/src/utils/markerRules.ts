/**
 * Who may take a mark back (security sweep 2026-12-17 follow-up): the person
 * who made it, or the session's host. A producer may add marks and remove
 * their own, never the host's or another producer's.
 */
export function mayRemoveMarker(role: string | null, callerId: string | undefined, authorId: unknown): boolean {
  if (role === 'host') return true;
  if (role !== 'producer' || !callerId) return false;
  return String(authorId ?? '') === callerId;
}
