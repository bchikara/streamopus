/**
 * Editing transitions in the document (lib/edit/transitions.ts holds what they are and where they play).
 * Pure; each returns a new document, or null when nothing would change. Checked by
 * lib/edit/__checks__/transitions.check.mjs.
 */

import { rangesOf, spans, type EditDoc } from './doc';
import { flowsInto } from './playback';
import { MAX_TRANSITION_SEC, MIN_TRANSITION_SEC, placeTransitions, TRANSITION_DEFAULT, type EditTransition, type PlacedTransition, type TransitionKind, type TransitionLook } from './transitions';

export const TRANSITION_NAMES: Record<TransitionKind, string> = { dissolve: 'Cross dissolve', black: 'Dip to black', white: 'Dip to white', push: 'Push', wipe: 'Wipe' };

/** A cut between two clips: `clip` is the clip after it, `at` the cut in EDITED seconds. Clips that play straight through are not a cut. */
export interface Join { clip: string; index: number; at: number }

export function joinsOf(doc: EditDoc): Join[] {
  const all = spans(doc);
  return all.slice(1).filter((s) => !flowsInto(doc.clips[s.index - 1], s.clip)).map((s) => ({ clip: s.clip.id, index: s.index, at: s.from }));
}

/** The transition the user picked for new ones (a 0.5 s cross dissolve until they choose). */
export const lookOf = (doc: EditDoc): TransitionLook => doc.transitionDefault ?? TRANSITION_DEFAULT;

export const transitionInto = (doc: EditDoc, clip: string): EditTransition | undefined => doc.transitions?.find((t) => t.clip === clip);

const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const clampLength = (sec: number) => round3(Math.min(MAX_TRANSITION_SEC, Math.max(MIN_TRANSITION_SEC, sec)));

/** The list with the key left out when empty, so an edit without transitions is stored as before. Entries for clips that are gone are dropped. */
function withList(doc: EditDoc, list: EditTransition[]): EditDoc {
  const ids = new Set(doc.clips.slice(1).map((c) => c.id));
  const kept = list.filter((t) => ids.has(t.clip));
  const { transitions: _old, ...rest } = doc;
  return kept.length ? { ...rest, transitions: kept } : rest;
}

/** Sets (or with null removes) the transition into `clip`. `patch` changes only what it names. */
export function setTransition(doc: EditDoc, clip: string, patch: Partial<Omit<EditTransition, 'clip'>> | null): EditDoc | null {
  const had = transitionInto(doc, clip);
  if (!patch) return had ? withList(doc, (doc.transitions ?? []).filter((t) => t.clip !== clip)) : null;
  const base = had ?? { clip, ...lookOf(doc) };
  const next: EditTransition = { clip, kind: patch.kind ?? base.kind, dur: clampLength(patch.dur ?? base.dur) };
  const hold = 'hold' in patch ? patch.hold : base.hold;
  if (hold) next.hold = true;
  if (had && JSON.stringify(had) === JSON.stringify(next)) return null;
  return withList(doc, [...(doc.transitions ?? []).filter((t) => t.clip !== clip), next]);
}

/** Every cut gets `look` (Descript's and iMovie's "apply to all"); a `hold` already chosen on a cut is kept. */
export function applyToAll(doc: EditDoc, look: TransitionLook): EditDoc | null {
  const joins = joinsOf(doc);
  if (joins.length === 0) return null;
  const list = joins.map((j) => { const had = transitionInto(doc, j.clip); return { clip: j.clip, kind: look.kind, dur: clampLength(look.dur), ...(had?.hold ? { hold: true } : {}) }; });
  return withList(doc, list);
}

export function removeAll(doc: EditDoc): EditDoc | null {
  return doc.transitions?.length ? withList(doc, []) : null;
}

/** Makes `look` the one new transitions start from. */
export function setDefault(doc: EditDoc, look: TransitionLook): EditDoc | null {
  const next = { kind: look.kind, dur: clampLength(look.dur) };
  if (JSON.stringify(doc.transitionDefault) === JSON.stringify(next)) return null;
  return { ...doc, transitionDefault: next };
}

/** Where each transition plays (as the player and the export place them). `duration`: the edit's own take's length. */
export function placedOf(doc: EditDoc, duration: number): PlacedTransition[] {
  return placeTransitions(doc, rangesOf(doc, duration));
}
