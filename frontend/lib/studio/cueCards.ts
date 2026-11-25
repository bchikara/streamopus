/**
 * Cue cards on the browser side (server rules: backend/src/utils/cueCards.ts).
 * Presets, the length cap, and reading "@Sam wrap up" typed in chat by the
 * host or a producer so it can go as a cue card instead of a chat line
 * (StreamYard's @mention banner).
 */

export const CUE_TEXT_MAX = 80;
/** A card hides by itself after this long if nobody dismisses it. */
export const CUE_AUTO_HIDE_MS = 12_000;

export const CUE_PRESETS: ReadonlyArray<string> = [
  'Wrap up in 2 min',
  "You're next",
  'Speak up a little',
  'Look at the camera',
  'Great, keep going',
];

/** 'guests' or a user id. */
export type CueTo = string;

export interface CuePerson { readonly userId: string; readonly name: string }

export interface CueMention { readonly to: CueTo; readonly label: string; readonly text: string }

const GUESTS_WORDS = ['guests', 'all guests', 'everyone'];

export function clampCue(text: string): string {
  return Array.from(text.replace(/\s+/g, ' ').trimStart()).slice(0, CUE_TEXT_MAX).join('');
}

/**
 * "@Sam Lee wrap up" -> Sam Lee and "wrap up". The longest matching name wins
 * (so "@Sam Lee" beats "@Sam"); a name must be followed by a space or the end.
 * Null when the line does not start with a known @name or has no cue after it.
 */
export function parseCueMention(input: string, people: ReadonlyArray<CuePerson>): CueMention | null {
  const line = input.trimStart();
  if (!line.startsWith('@')) return null;
  const rest = line.slice(1);
  const lower = rest.toLowerCase();
  const candidates: Array<{ to: CueTo; label: string; key: string }> = [
    ...people.filter((p) => p.name.trim()).map((p) => ({ to: p.userId, label: p.name.trim(), key: p.name.trim().toLowerCase() })),
    ...GUESTS_WORDS.map((w) => ({ to: 'guests', label: 'all guests', key: w })),
  ].sort((a, b) => b.key.length - a.key.length);
  for (const c of candidates) {
    if (!lower.startsWith(c.key)) continue;
    const after = rest.slice(c.key.length);
    if (after && !/^[\s,:]/.test(after)) continue;
    const text = clampCue(after.replace(/^[\s,:]+/, '').trim());
    return text ? { to: c.to, label: c.label, text } : null;
  }
  return null;
}

/** Who a cue went to, in words. */
export function cueToLabel(to: CueTo, people: ReadonlyArray<CuePerson>): string {
  if (to === 'guests') return 'all guests';
  return people.find((p) => p.userId === to)?.name || 'them';
}
