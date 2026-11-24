import { applyToAll, joinsOf, lookOf, removeAll, setDefault, setTransition, TRANSITION_NAMES, transitionInto } from '@/lib/edit/transitionOps';
import type { EditTransition } from '@/lib/edit/transitions';
import { spoken } from '@/lib/edit/doc';
import type { Editor } from '../editor';

/**
 * Commands on transitions. Each is one named undo step and behaves the same from the timeline, the panel and the
 * keyboard (Delete on a picked cut removes its transition).
 */

/** The side panel for transitions (its id in panels.ts). */
export const TRANSITIONS_PANEL = 'transitions';

/** Picks a cut and brings its panel forward. */
export function pickJoin(editor: Editor, clip: string): void {
  editor.select({ kind: 'join', id: clip });
  editor.show(TRANSITIONS_PANEL);
}

/** Adds the default transition at a cut (iMovie's Add Cross Dissolve; Clipchamp's + on the join) and picks it. */
export function addTransition(editor: Editor, clip: string): void {
  const next = setTransition(editor.store.doc, clip, {});
  if (next) editor.store.commit(next, `Added ${TRANSITION_NAMES[lookOf(editor.store.doc).kind].toLowerCase()}`);
  pickJoin(editor, clip);
}

export function changeTransition(editor: Editor, clip: string, patch: Partial<Omit<EditTransition, 'clip'>>, label: string): void {
  const next = setTransition(editor.store.doc, clip, patch);
  if (next) editor.store.commit(next, label);
}

export function removeTransition(editor: Editor, clip: string): void {
  const next = setTransition(editor.store.doc, clip, null);
  if (next) { editor.store.commit(next, 'Removed a transition'); editor.store.say('Transition removed. Undo brings it back.'); }
}

/** Every cut gets the default transition. */
export function transitionAll(editor: Editor): void {
  const look = lookOf(editor.store.doc);
  const next = applyToAll(editor.store.doc, look);
  if (!next) { editor.store.say('There is no cut to put a transition on yet.'); return; }
  const n = joinsOf(editor.store.doc).length;
  editor.store.commit(next, `${TRANSITION_NAMES[look.kind]} on every cut`);
  editor.store.say(`${TRANSITION_NAMES[look.kind]}, ${spoken(look.dur)}, on all ${n} cut${n === 1 ? '' : 's'}.`);
}

export function clearTransitions(editor: Editor): void {
  const next = removeAll(editor.store.doc);
  if (next) { editor.store.commit(next, 'Removed every transition'); editor.store.say('Every transition removed. Undo brings them back.'); }
}

/** The picked cut's transition becomes the default for Add and Apply to all. */
export function makeDefault(editor: Editor, clip: string): void {
  const t = transitionInto(editor.store.doc, clip);
  const next = t ? setDefault(editor.store.doc, { kind: t.kind, dur: t.dur }) : null;
  if (next) { editor.store.commit(next, 'Changed the default transition'); editor.store.say(`New transitions are now ${TRANSITION_NAMES[t?.kind ?? 'dissolve'].toLowerCase()}, ${spoken(t?.dur ?? 0.5)}.`); }
}

/** Plays a stretch around a cut once (from a second before to a second after) and stops: the panel's Play button. */
export function playAround(editor: Editor, at: number, half: number): void {
  const { player } = editor;
  const stop = Math.min(player.length, at + half + 1);
  player.seek(Math.max(0, at - half - 1));
  player.play();
  let off: (() => void) | null = null;
  let seen = 0;
  off = player.onTime((t) => {
    // The first calls come before the clock starts; after that, stop at the end or when someone else paused.
    if (++seen < 3) return;
    if (t >= stop - 0.001) { player.pause(); off?.(); } else if (!player.getState().playing) off?.();
  });
}
