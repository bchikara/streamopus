/**
 * The host's attendee controls, as pure rules (Zoom's participant panel, Meet's
 * host controls, StreamYard's "Bring on stage" from comments, Riverside's
 * spotlight): a raised-hand queue in the order hands went up, Mute all,
 * Spotlight one person in the stream, and Presenter (a guest allowed to share
 * a screen when guests in general may not).
 *
 * Who may do what (the server applies it to every socket event):
 * - host and producers run every control; a producer cannot act on the host or
 *   on another producer;
 * - anyone may raise or lower their own hand;
 * - Mute all mutes every guest, never the host or a producer;
 * - only guests are made presenters (the host and producers already share).
 *
 * Pure so it is checkable without a database (__checks__/attendee-controls.check.ts).
 */

export type Role = 'host' | 'producer' | 'guest';

export interface HandEntry { userId: string; at: number }

const ID = /^[0-9a-f]{24}$/i;

/** Reads the stored queue: valid entries only, one per person (the earliest), oldest first. */
export function readHands(raw: unknown): HandEntry[] {
  if (!Array.isArray(raw)) return [];
  const best = new Map<string, number>();
  for (const x of raw as Array<{ userId?: unknown; at?: unknown }>) {
    const id = x && x.userId != null ? String(x.userId) : '';
    const at = x?.at instanceof Date ? x.at.getTime() : typeof x?.at === 'number' ? x.at : NaN;
    if (!ID.test(id) || !Number.isFinite(at)) continue;
    const had = best.get(id);
    if (had === undefined || at < had) best.set(id, at);
  }
  return handOrder([...best.entries()].map(([userId, at]) => ({ userId, at })));
}

/** First up, first in line; equal times keep a stable order by id. */
export function handOrder(queue: HandEntry[]): HandEntry[] {
  return [...queue].sort((a, b) => a.at - b.at || a.userId.localeCompare(b.userId));
}

/** Raising again keeps your place (a double click must not send you to the back). */
export function raiseHand(queue: HandEntry[], userId: string, now: number): HandEntry[] {
  if (queue.some((h) => h.userId === userId)) return handOrder(queue);
  return handOrder([...queue, { userId, at: now }]);
}

export function lowerHand(queue: HandEntry[], userId: string): HandEntry[] {
  return queue.filter((h) => h.userId !== userId);
}

/** The queue as shown: only people still on the crew (removed people drop out). */
export function visibleHands(queue: HandEntry[], crew: ReadonlySet<string>): HandEntry[] {
  return handOrder(queue.filter((h) => crew.has(h.userId)));
}

/** Everyone Mute all reaches: the guests. The host and producers are never muted by it. */
export function muteAllTargets(i: { hostId: string; crew: Array<{ userId: string; role: 'producer' | 'guest' }>; caller: string }): string[] {
  return i.crew.filter((c) => c.role === 'guest' && c.userId !== i.hostId && c.userId !== i.caller).map((c) => c.userId);
}

/**
 * May this person turn their own mic back on? The host and producers always.
 * A guest unless "Host must allow unmute" is on (guestCan.unmute false), and
 * then only once the host asked them to.
 */
export function mayUnmuteSelf(i: { role: Role; guestsMayUnmute: boolean; askedToUnmute: boolean }): boolean {
  if (i.role !== 'guest') return true;
  return i.guestsMayUnmute || i.askedToUnmute;
}

/**
 * Who can hold the spotlight. A show: the people on stage. A meeting has no
 * stage (live-large-meetings): anyone seated, the host and the crew, which is
 * what spotlight:set already allows for a meeting (socket/handlers/attendeeHandlers.ts).
 */
export function spotlightCandidates(i: { meeting: boolean; stage: readonly string[]; hostId: string; crew: readonly string[] }): string[] {
  return i.meeting ? [i.hostId, ...i.crew] : [...i.stage];
}

/** The spotlight in force: only someone who may hold it (spotlightCandidates). Anyone else clears it. */
export function activeSpotlight(spotlight: string | null | undefined, stage: readonly string[]): string | null {
  return spotlight && stage.includes(spotlight) ? spotlight : null;
}

/**
 * Who the stream's people slots show. With a spotlight, only that person (the
 * scene's people layout then lays out one person); without one, everyone in
 * their seats. Sound is not affected: everyone on stage is still heard.
 */
export function spotlightOrder(order: readonly string[], spotlight: string | null | undefined): string[] {
  return spotlight && order.includes(spotlight) ? [spotlight] : [...order];
}

/** May a guest share a screen: when guests may, or when they were made a presenter. */
export function mayShareScreen(i: { role: Role; guestsMayShare: boolean; presenter: boolean }): boolean {
  if (i.role !== 'guest') return true;
  return i.guestsMayShare || i.presenter;
}

export type Control = 'mute-all' | 'video-off-all' | 'spotlight' | 'clear-spotlight' | 'presenter' | 'bring-on' | 'backstage' | 'lower-hand' | 'raise-hand' | 'rehearsal';

/**
 * The permission rule for one control. `target` is the role of the person it is
 * aimed at (null for controls aimed at nobody, such as Mute all or a rehearsal).
 */
export function mayUse(i: { control: Control; actor: Role | null; target: Role | null; self: boolean }): boolean {
  const { control, actor, target, self } = i;
  if (!actor) return false;
  if (control === 'raise-hand') return self;
  if (control === 'lower-hand' && self) return true;
  const runs = actor === 'host' || actor === 'producer';
  if (!runs) return false;
  switch (control) {
    case 'mute-all':
    case 'video-off-all':
    case 'rehearsal':
    case 'clear-spotlight':
      return target === null;
    case 'spotlight':
      // Anyone on stage, the host included.
      return target !== null && target !== 'producer';
    case 'presenter':
    case 'bring-on':
    case 'backstage':
      return target === 'guest';
    case 'lower-hand':
      return target !== null && (actor === 'host' || target === 'guest');
    default:
      return false;
  }
}
