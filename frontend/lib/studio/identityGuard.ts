/**
 * One studio tab, one identity. Sign-in is per browser profile, so opening a
 * guest link in another tab can sign the whole profile in as someone else; a
 * tab that kept rejoining would then come back as that other account and kick
 * itself out of the room in a loop. The tab remembers who it joined as and
 * stops (no reconnect) when that changes, or when LiveKit says the same
 * account opened the studio in another window (DUPLICATE_IDENTITY).
 */

export type IdentityDecision = 'rejoin' | 'stop-identity-changed' | 'stop-replaced';

export interface IdentityInput {
  /** Who this tab joined as; null before it joined. */
  readonly joinedUserId: string | null;
  /** Who the browser is signed in as now; null when signed out. */
  readonly currentUserId: string | null;
  /** LiveKit dropped this tab because the same identity joined elsewhere. */
  readonly duplicateIdentity?: boolean;
}

export function identityDecision(input: IdentityInput): IdentityDecision {
  if (input.duplicateIdentity) return 'stop-replaced';
  if (!input.joinedUserId) return 'rejoin';
  return input.currentUserId === input.joinedUserId ? 'rejoin' : 'stop-identity-changed';
}

/** 'meeting-full': the meeting is at its plan's size (backend services/billing/meetingSeats.ts); the call server gave no seat. */
export type StudioRemoval = 'identity-changed' | 'replaced' | 'meeting-full';

/** The account a JWT names. Best effort, no verification (the server checks the token). */
export function userIdOfToken(token: string | null | undefined): string | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const payload: unknown = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    if (!payload || typeof payload !== 'object') return null;
    const p = payload as Record<string, unknown>;
    const id = p.userId ?? p.id ?? p.sub;
    return typeof id === 'string' && id ? id : null;
  } catch {
    // Not a JWT: treated as no identity.
    return null;
  }
}

/** The one line shown when this tab stopped. `nowName` is the account signed in now, when known. */
export function removalMessage(why: StudioRemoval, nowName: string | null): string {
  if (why === 'replaced') return 'You opened the studio in another window, so this one left the room.';
  if (why === 'meeting-full') return 'This meeting is full. You can try again when someone leaves.';
  if (!nowName) return 'This browser’s sign-in changed in another tab, so this window was signed out of the studio. Reload to continue.';
  return `You joined as ${nowName} in another tab of this browser, so this window was signed out of the studio. Reload to continue as ${nowName}.`;
}

/** Thrown when the token endpoint answers that the meeting is at its size (403 `meeting-full`). */
export class MeetingFullError extends Error {
  constructor() {
    super('This meeting is full');
    this.name = 'MeetingFullError';
  }
}

/** Thrown when the token endpoint answers for a different account than the tab joined as. */
export class IdentityChangedError extends Error {
  constructor() {
    super('The signed-in account changed in another tab');
    this.name = 'IdentityChangedError';
  }
}
