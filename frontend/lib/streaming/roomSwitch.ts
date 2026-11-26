/**
 * Which LiveKit room this tab should be in for a session: the session's main
 * room, or a breakout room the server put this person in (backend
 * services/breakouts.ts). LiveKitManager stays unaware of breakouts: the
 * studio context asks liveKitRoomFor() when it joins or rejoins, so a reconnect
 * lands in the current room, and the server only issues a token for a
 * breakout room to the people in it.
 */

let target: { sessionId: string; room: string } | null = null;
const listeners = new Set<() => void>();

export function liveKitRoomFor(sessionId: string): string {
  return target && target.sessionId === sessionId ? target.room : sessionId;
}

/** True while this tab is (or is moving) in a breakout room of that session. */
export function inBreakout(sessionId: string | null): boolean {
  return Boolean(sessionId && target && target.sessionId === sessionId);
}

/** Set (or clear, with null) the breakout room to be in. Answers whether it changed. */
export function setRoomTarget(sessionId: string, room: string | null): boolean {
  const next = room && room !== sessionId ? { sessionId, room } : null;
  if (next?.room === target?.room && next?.sessionId === target?.sessionId) return false;
  target = next;
  listeners.forEach((fn) => fn());
  return true;
}

export function subscribeRoomTarget(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
