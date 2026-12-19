/**
 * Cue cards (StreamYard's @mention banner): the host or a producer sends a
 * short private card to one person in the room, or to every guest. Never on
 * air: the card goes to the target's own sockets only, never into room
 * metadata the stream renderer reads.
 *
 * Pure so the rules are checkable without a server (__checks__/cue-cards.check.ts).
 */

export const CUE_TEXT_MAX = 80;
/** Sending is a burst at most: a few cards in a short window per sender. */
export const CUE_BURST = 5;
export const CUE_WINDOW_MS = 10_000;

/** One person (a user id) or every guest in the room. */
export type CueTarget = { kind: 'user'; userId: string } | { kind: 'guests' };

export interface PresentPerson { readonly userId: string; readonly crew: boolean }

/** Trimmed, one line, at most CUE_TEXT_MAX characters; null when nothing is left. */
export function normalizeCueText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return Array.from(text).slice(0, CUE_TEXT_MAX).join('');
}

/** 'guests', or someone in the room other than the sender. Anything else is refused (null). */
export function normalizeCueTarget(raw: unknown, self: string, present: ReadonlyArray<PresentPerson>): CueTarget | null {
  if (raw === 'guests') return { kind: 'guests' };
  if (typeof raw !== 'string' || !/^[0-9a-f]{24}$/.test(raw) || raw === self) return null;
  return present.some((p) => p.userId === raw) ? { kind: 'user', userId: raw } : null;
}

/** The user ids that receive the card: the person, or every guest (never the sender, never crew for 'guests'). */
export function cueRecipients(target: CueTarget, self: string, present: ReadonlyArray<PresentPerson>): string[] {
  const ids = target.kind === 'user'
    ? present.filter((p) => p.userId === target.userId).map((p) => p.userId)
    : present.filter((p) => !p.crew && p.userId !== self).map((p) => p.userId);
  return Array.from(new Set(ids));
}

/** Sliding-window limit: the next stamps when this send is allowed, or null when it is refused. */
export function allowCue(stamps: ReadonlyArray<number>, now: number): number[] | null {
  const recent = stamps.filter((t) => now - t < CUE_WINDOW_MS);
  if (recent.length >= CUE_BURST) return null;
  return [...recent, now];
}

/** Only someone the card went to can mark it seen. */
export function maySee(card: { readonly to: ReadonlyArray<string> } | null, userId: string): boolean {
  return Boolean(card && card.to.includes(userId));
}
