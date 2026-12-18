/**
 * Which voices this browser receives in a large meeting: the latest N
 * speakers (N from the server, MEETING_TOP_SPEAKERS, default 5). Nobody
 * else's audio is subscribed, so a 300-person meeting costs each listener
 * about five audio streams instead of 299.
 *
 * How it knows who speaks without hearing them: LiveKit's server measures
 * every published mic (the audio-level header on each packet) and sends each
 * client the room's active speakers, subscribed or not
 * (RoomEvent.ActiveSpeakersChanged). This keeps a slot per voice:
 *
 * - someone who starts speaking takes a free slot, or the slot of the holder
 *   who has been quiet longest (never one who is speaking right now);
 * - a holder keeps the slot while quiet, so a back-and-forth between a few
 *   people never re-subscribes and never clips;
 * - when everyone in the slots is speaking at once, a new voice waits;
 * - people who left drop out.
 *
 * The limit of doing this on the client: a new speaker's first syllables
 * arrive after the server has noticed them (about a speaker update, ~0.3 s)
 * plus one subscription round trip. docs/LARGE_MEETINGS.md has the numbers
 * and why true selective forwarding is the media server's job.
 *
 * Pure (no LiveKit import) so it is checkable: __checks__/large-meeting.check.mjs.
 */

export interface SpeakerSlots {
  /** Who holds a slot, oldest holder first. */
  holders: string[];
  /** When each holder last spoke (ms). */
  lastSpoke: Record<string, number>;
}

export const NO_SLOTS: SpeakerSlots = { holders: [], lastSpoke: {} };

/**
 * The slots after a speaker update. `speaking` is the server's current list
 * (loudest first); `present` everyone still in the room.
 */
export function nextSlots(prev: SpeakerSlots, speaking: readonly string[], present: ReadonlySet<string>, n: number, now: number): SpeakerSlots {
  const size = Math.max(1, Math.floor(n));
  const holders = prev.holders.filter((id) => present.has(id));
  const lastSpoke: Record<string, number> = {};
  for (const id of holders) lastSpoke[id] = prev.lastSpoke[id] ?? 0;
  const talking = new Set(speaking);
  for (const id of speaking) {
    if (!present.has(id)) continue;
    if (holders.includes(id)) { lastSpoke[id] = now; continue; }
    if (holders.length < size) { holders.push(id); lastSpoke[id] = now; continue; }
    const quiet = holders.filter((h) => !talking.has(h)).sort((a, b) => lastSpoke[a] - lastSpoke[b])[0];
    if (!quiet) continue;
    holders.splice(holders.indexOf(quiet), 1);
    delete lastSpoke[quiet];
    holders.push(id);
    lastSpoke[id] = now;
  }
  // Trim if N shrank: the quietest go first.
  while (holders.length > size) {
    const quiet = [...holders].sort((a, b) => lastSpoke[a] - lastSpoke[b])[0];
    holders.splice(holders.indexOf(quiet), 1);
    delete lastSpoke[quiet];
  }
  return { holders, lastSpoke };
}

/** Same holders as before: nothing to re-subscribe. */
export function sameHolders(a: SpeakerSlots, b: SpeakerSlots): boolean {
  return a.holders.length === b.holders.length && a.holders.every((id) => b.holders.includes(id));
}

/** The person to feature in speaker view: whoever is speaking loudest now, else the slot holder who spoke last. */
export function currentSpeaker(slots: SpeakerSlots, speaking: readonly string[]): string | null {
  const now = speaking.find((id) => slots.holders.includes(id));
  if (now) return now;
  return [...slots.holders].sort((a, b) => slots.lastSpoke[b] - slots.lastSpoke[a])[0] ?? null;
}
