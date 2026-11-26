/**
 * Soundboard hotkeys (Streamlabs and OBS hotkeys, Elgato Stream Deck pads):
 * one key per pad, 1 to 9, 0 or a letter, and one key that stops every sound.
 * Keys are stored as `KeyboardEvent.code` (Digit1, KeyA) so they keep working
 * with Alt held, which changes `key` on a Mac. A modifier for all pads (Alt or
 * Shift) keeps them clear of the studio's single-key shortcuts
 * (StudioShortcuts.tsx: M, V, H, K, Space, ?; useShowKeys.ts: F, L, G, S and
 * Shift+L; Shift+K; and keys scenes use as hotkeys).
 * Pure, so the key rules are checkable.
 */

export type PadModifier = 'none' | 'alt' | 'shift';
export const PAD_MODIFIERS: readonly PadModifier[] = ['none', 'alt', 'shift'];

/** Single keys the studio already uses, by code, with what they do. */
export const STUDIO_KEYS: Readonly<Record<string, string>> = {
  KeyM: 'mute your mic', KeyV: 'turn your camera on or off', KeyH: 'raise your hand', KeyK: 'mark a moment',
  KeyF: 'fire the last moment', KeyL: 'show the lower third', KeyG: 'clean feed', KeyS: 'the countdown',
};
/** Shift combinations the studio already uses. */
export const STUDIO_SHIFT_KEYS: Readonly<Record<string, string>> = { KeyK: 'take back a mark', KeyL: 'hide the lower third' };

/** The code for a typed key ('1', 'a', 'Digit1', 'KeyA'), or null when it is not 0-9 or A-Z. */
export function parsePadKey(input: string): string | null {
  const s = input.trim();
  if (/^Digit[0-9]$/.test(s) || /^Key[A-Z]$/.test(s)) return s;
  if (/^[0-9]$/.test(s)) return `Digit${s}`;
  if (/^[a-zA-Z]$/.test(s)) return `Key${s.toUpperCase()}`;
  return null;
}

/** What a code shows on a pad: '1', 'A'. */
export const keyChar = (code: string): string => (code.startsWith('Digit') ? code.slice(5) : code.startsWith('Key') ? code.slice(3) : code);

/** The full label, with the modifier: 'Alt+1', 'Shift+A', '7'. */
export function keyLabel(code: string, modifier: PadModifier): string {
  const c = keyChar(code);
  return modifier === 'alt' ? `Alt+${c}` : modifier === 'shift' ? `Shift+${c}` : c;
}

export interface KeyEventLike { code: string; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }

/** The pad code a key press is, when its modifiers are exactly the board's; null otherwise. */
export function matchPadKey(e: KeyEventLike, modifier: PadModifier): string | null {
  if (e.ctrlKey || e.metaKey) return null;
  if (e.altKey !== (modifier === 'alt') || e.shiftKey !== (modifier === 'shift')) return null;
  return parsePadKey(e.code);
}

export interface KeyUse {
  /** Keys scenes use as hotkeys (single characters, as the scene editor stores them). */
  sceneKeys: readonly string[];
  /** Codes other pads use, with the pad's name. */
  pads: Readonly<Record<string, string>>;
  /** The stop-all code, if any. */
  stopAll: string | null;
}

/** Why `code` cannot be used with `modifier`, in plain words; null when it is free. */
export function keyConflict(code: string, modifier: PadModifier, use: KeyUse): string | null {
  const label = keyLabel(code, modifier);
  if (modifier === 'none' && STUDIO_KEYS[code]) return `${label} already does ${STUDIO_KEYS[code]}. Pick another key or use Alt.`;
  if (modifier === 'shift' && STUDIO_SHIFT_KEYS[code]) return `${label} already does ${STUDIO_SHIFT_KEYS[code]}. Pick another key or use Alt.`;
  if (modifier === 'none' && use.sceneKeys.map((k) => k.toLowerCase()).includes(keyChar(code).toLowerCase())) return `${label} switches a scene. Pick another key or use Alt.`;
  if (use.stopAll === code) return `${label} stops all sounds.`;
  if (use.pads[code]) return `${label} already plays ${use.pads[code]}.`;
  return null;
}

/** Every saved key that clashes once the board's modifier changes, as plain lines. */
export function conflictsFor(modifier: PadModifier, pads: Readonly<Record<string, string>>, stopAll: string | null, sceneKeys: readonly string[]): string[] {
  const out: string[] = [];
  const codes = [...Object.keys(pads), ...(stopAll ? [stopAll] : [])];
  for (const code of codes) {
    const clash = keyConflict(code, modifier, { sceneKeys, pads: {}, stopAll: null });
    if (clash) out.push(clash);
  }
  return out;
}

/** What a key press means for the board: a pad's code, stop all, or nothing. Scene keys win over plain pad keys. */
export function padKeyAction(e: KeyEventLike, modifier: PadModifier, padCodes: readonly string[], stopAll: string | null, sceneKeys: readonly string[]): { type: 'pad'; code: string } | { type: 'stopAll' } | null {
  const code = matchPadKey(e, modifier);
  if (!code) return null;
  if (modifier === 'none' && (STUDIO_KEYS[code] || sceneKeys.map((k) => k.toLowerCase()).includes(keyChar(code).toLowerCase()))) return null;
  if (stopAll === code) return { type: 'stopAll' };
  return padCodes.includes(code) ? { type: 'pad', code } : null;
}
