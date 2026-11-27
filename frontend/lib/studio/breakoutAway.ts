/**
 * Who is away in a breakout room, for the screens that sit beside the
 * breakout layer (the host's People list and stage). The breakout layer holds
 * the server's view (components/studio/breakouts/useBreakouts.ts) and publishes
 * lib/studio/breakouts.ts awayFromMain() here; readers subscribe. No imports,
 * so the check runs in plain node.
 */

const EMPTY: ReadonlyMap<string, string> = new Map();
let current: { sessionId: string; away: ReadonlyMap<string, string> } | null = null;
const listeners = new Set<() => void>();

function sameAway(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

/** userId -> room name for that session; an empty map when nobody is away. */
export function breakoutAwayOf(sessionId: string): ReadonlyMap<string, string> {
  return current && current.sessionId === sessionId ? current.away : EMPTY;
}

/** Publish (or with an empty map, clear) who is away. Listeners hear only real changes. */
export function setBreakoutAway(sessionId: string, away: ReadonlyMap<string, string>): void {
  const before = breakoutAwayOf(sessionId);
  if (sameAway(before, away) && (current?.sessionId === sessionId || away.size === 0)) return;
  current = away.size === 0 ? null : { sessionId, away };
  listeners.forEach((l) => l());
}

export function subscribeBreakoutAway(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
