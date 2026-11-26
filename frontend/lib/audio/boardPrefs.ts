import { PAD_MODIFIERS, parsePadKey, type PadModifier } from './padKeys';

/**
 * Each person's soundboard settings: per sound its type (a music bed, or an
 * effect/stinger), whether it ducks under voices, whether it loops, and its
 * key; for the board the key modifier and the stop-all key. A music bed
 * ducks, loops and fades in and out by default; an effect plays once at full
 * level (Streamlabs/vMix: beds are looped inputs with ducking, stingers are
 * one-shots). Pure: stored per user by boardPrefsStore.ts.
 */

export type PadKind = 'bed' | 'effect';

export interface PadPrefs { kind: PadKind; duck: boolean; loop: boolean; key: string | null }
export interface BoardPrefs { modifier: PadModifier; stopAll: string | null; pads: Record<string, PadPrefs> }

/** 0 stops every sound unless the person picks another key. */
export const DEFAULT_STOP_ALL = 'Digit0';
export const DEFAULT_BOARD: BoardPrefs = { modifier: 'none', stopAll: DEFAULT_STOP_ALL, pads: {} };

/** A sound's settings before anyone changed them: built-in music is a bed. */
export function padDefaults(category?: string): PadPrefs {
  return category === 'music' ? { kind: 'bed', duck: true, loop: true, key: null } : { kind: 'effect', duck: false, loop: false, key: null };
}

export function padPrefs(board: BoardPrefs, id: string, category?: string): PadPrefs {
  return board.pads[id] ?? padDefaults(category);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const MAX_PADS = 200;

function readPad(raw: unknown): PadPrefs | null {
  if (!isObj(raw)) return null;
  const kind: PadKind = raw.kind === 'bed' ? 'bed' : 'effect';
  return { kind, duck: raw.duck === true, loop: raw.loop === true, key: typeof raw.key === 'string' ? parsePadKey(raw.key) : null };
}

/** Whatever was stored (older or hand-edited) as a full, clean state; one key never ends up on two pads. */
export function readBoardPrefs(raw: unknown): BoardPrefs {
  if (!isObj(raw)) return DEFAULT_BOARD;
  const modifier = PAD_MODIFIERS.includes(raw.modifier as PadModifier) ? (raw.modifier as PadModifier) : 'none';
  const stopAll = raw.stopAll === null ? null : typeof raw.stopAll === 'string' ? parsePadKey(raw.stopAll) : DEFAULT_STOP_ALL;
  const pads: Record<string, PadPrefs> = {};
  const taken = new Set<string>(stopAll ? [stopAll] : []);
  if (isObj(raw.pads)) {
    for (const [id, v] of Object.entries(raw.pads).slice(0, MAX_PADS)) {
      const p = readPad(v);
      if (!p || id.length > 80) continue;
      if (p.key && taken.has(p.key)) p.key = null;
      if (p.key) taken.add(p.key);
      pads[id] = p;
    }
  }
  return { modifier, stopAll, pads };
}

/** Sets one sound's settings; a key given to it is taken off any other pad and off stop all. */
export function setPad(board: BoardPrefs, id: string, next: PadPrefs): BoardPrefs {
  const pads: Record<string, PadPrefs> = {};
  for (const [k, p] of Object.entries(board.pads)) pads[k] = next.key && p.key === next.key && k !== id ? { ...p, key: null } : p;
  pads[id] = next;
  return { ...board, stopAll: next.key && board.stopAll === next.key ? null : board.stopAll, pads };
}

/** Sets the stop-all key; a pad holding it gives it up. */
export function setStopAll(board: BoardPrefs, code: string | null): BoardPrefs {
  const pads: Record<string, PadPrefs> = {};
  for (const [k, p] of Object.entries(board.pads)) pads[k] = code && p.key === code ? { ...p, key: null } : p;
  return { ...board, stopAll: code, pads };
}

/** Codes in use by pads, with the pad id. */
export function padCodes(board: BoardPrefs): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, p] of Object.entries(board.pads)) if (p.key) out[p.key] = id;
  return out;
}
