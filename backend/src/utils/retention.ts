/**
 * Retention rules that code enforces, in one place so docs/legal/DATA_RETENTION.md
 * and the checks read the same numbers. Pure; checked by
 * __checks__/retention.check.ts.
 *
 * The other periods in the schedule live with the code that applies them
 * (notifications' TTL index, export links, resumable uploads, backups) and
 * are listed in the document with their source.
 */

const DAY_MS = 24 * 3600 * 1000;

/** An account-free guest (name only, made by a join link) with nothing recorded is deleted after this long unused. */
export const GUEST_INACTIVE_DAYS = 90;

/** How often the retention sweep runs, and how many guests one pass looks at (the rest wait for the next pass). */
export const SWEEP_EVERY_MS = 6 * 3600 * 1000;
export const SWEEP_BATCH = 200;

export interface GuestFacts {
  provider: string;
  /** Account record last changed (made, renamed). */
  updatedAt: Date;
  /** Newest sign-in renewal (refresh token issued), if any. */
  lastSignIn?: Date | null;
  /** Newest time they entered a session (crew joinedAt), if any. */
  lastSeat?: Date | null;
  /** Any track of theirs in any recording: a host's show keeps them. */
  hasRecordings: boolean;
  /** Owns shows of their own (a guest account normally cannot). */
  ownsShows: boolean;
}

/** The newest sign of use of a guest account. */
export function lastActive(g: Pick<GuestFacts, 'updatedAt' | 'lastSignIn' | 'lastSeat'>): number {
  return Math.max(g.updatedAt.getTime(), g.lastSignIn?.getTime() ?? 0, g.lastSeat?.getTime() ?? 0);
}

/** May this account be deleted as an unused name-only guest? Never a real account, never one in a recording. */
export function guestExpired(g: GuestFacts, now: number, days = GUEST_INACTIVE_DAYS): boolean {
  if (g.provider !== 'guest' || g.hasRecordings || g.ownsShows) return false;
  return now - lastActive(g) >= days * DAY_MS;
}

/**
 * A name-only guest's tile photo (added in the green room) is for the session
 * they joined: cleared this long after it was added (a studio token lasts 6 h),
 * even while the account itself is kept.
 */
export const GUEST_PHOTO_HOURS = 24;

/** Should this guest's stored photo be cleared? Only Cue-stored photos of name-only guests. */
export function guestPhotoExpired(g: { provider: string; picture?: string | null; updatedAt: Date }, now: number, hours = GUEST_PHOTO_HOURS): boolean {
  if (g.provider !== 'guest' || !g.picture || !g.picture.startsWith('/api/user/avatar/')) return false;
  return now - g.updatedAt.getTime() >= hours * 3600 * 1000;
}

/** The cutoff date for a period in days. */
export const cutoff = (now: number, days: number): Date => new Date(now - days * DAY_MS);
