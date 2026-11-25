/**
 * What the studio does when its socket connects. In socket.io-client v4 the
 * socket itself never emits `reconnect` (the Manager, `socket.io`, does); the
 * socket emits `connect` again. The server forgets a dropped socket's rooms, so
 * every reconnect must join the studio again, unless the tab left on purpose,
 * was stopped, or the browser now holds a different account
 * (lib/studio/identityGuard.ts): rejoining as that account would kick the other tab.
 * Same rule as identityDecision there (kept import-free so the check runs in plain node).
 */

export type SocketRejoinDecision = 'none' | 'rejoin' | 'stop-identity-changed';

export interface SocketRejoinInput {
  /** The socket had dropped since it last connected (the first connect is the join flow's job). */
  readonly wasDisconnected: boolean;
  /** The studio this tab is in; null before joining or after leaving. */
  readonly sessionId: string | null;
  /** The tab was stopped (identity changed, opened elsewhere). */
  readonly stopped: boolean;
  readonly joinedUserId: string | null;
  /** The account in the browser now; null when it cannot be read (the server still checks the token). */
  readonly currentUserId: string | null;
}

export function socketRejoinDecision(input: SocketRejoinInput): SocketRejoinDecision {
  if (!input.wasDisconnected || !input.sessionId || input.stopped) return 'none';
  if (!input.currentUserId) return 'rejoin';
  if (!input.joinedUserId) return 'rejoin';
  return input.currentUserId === input.joinedUserId ? 'rejoin' : 'stop-identity-changed';
}
