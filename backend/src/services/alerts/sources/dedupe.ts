/**
 * The same event can reach Cue twice: Twitch resends a notification it was
 * not sure arrived (same message id), and a host who connected Twitch and
 * Streamlabs (or StreamElements) hears about one Twitch follow from both.
 * Two keys catch both: the platform's own event id, kept for 10 minutes, and
 * kind + name + amount across all sources, kept for 20 seconds (two real
 * follows by the same person 20 s apart do not happen; a sub and a tip do
 * not collide because the kind differs). Pure, per session, bounded.
 */

export const SAME_EVENT_MS = 20_000;
export const EVENT_ID_MS = 10 * 60_000;
const MAX_KEYS = 2000;

export interface DedupeInput { platform: string; kind: string; name: string; amount?: number; eventId?: string }

const crossKey = (e: DedupeInput): string => `x|${e.kind}|${e.name.trim().toLowerCase()}|${e.amount ?? ''}`;

export class AlertDeduper {
  private seen = new Map<string, Map<string, number>>();

  /** True when this event was already let through (and so should be dropped); records it otherwise. */
  isDuplicate(sessionId: string, e: DedupeInput, now: number): boolean {
    const keys = this.keys(sessionId, now);
    const idKey = e.eventId ? `id|${e.platform}|${e.eventId}` : '';
    const cross = crossKey(e);
    if (idKey && (keys.get(idKey) ?? 0) > now) return true;
    if ((keys.get(cross) ?? 0) > now) return true;
    if (idKey) keys.set(idKey, now + EVENT_ID_MS);
    keys.set(cross, now + SAME_EVENT_MS);
    return false;
  }

  forget(sessionId: string): void {
    this.seen.delete(sessionId);
  }

  private keys(sessionId: string, now: number): Map<string, number> {
    let keys = this.seen.get(sessionId);
    if (!keys) {
      keys = new Map();
      this.seen.set(sessionId, keys);
    }
    if (keys.size > MAX_KEYS) {
      for (const [k, until] of keys) if (until <= now) keys.delete(k);
      // Still too many live keys (a flood): drop the oldest half.
      if (keys.size > MAX_KEYS) [...keys.keys()].slice(0, keys.size / 2).forEach((k) => keys?.delete(k));
    }
    return keys;
  }
}
