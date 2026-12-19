'use client';

import { useCallback, useRef } from 'react';
import type { SpeakerView } from '@/lib/edit/speakers';

/**
 * Fixes to the take's transcript itself (word spelling, speaker names and
 * merges), as opposed to cuts of the edit: they never move or remove media,
 * and they belong to the take, so every edit, caption and file shows them.
 * Because they are saved on the server and not in the edit document, they
 * keep their own undo and redo here: each fix knows how to take itself back
 * and how to do itself again. Shared by the editor's transcript and the
 * Library's (SessionTranscript.tsx), so both behave the same.
 */

/** A saved fix: how to take it back and do it again (each null when saved, else the reason). */
export interface Fix { undo: () => Promise<string | null>; redo: () => Promise<string | null> }

/** A change to one speaker: a new name (null: back to the label) or the label they are the same person as (null: not merged). */
export interface SpeakerChange { id: string; name?: string | null; sameAs?: string | null }

/** Renaming and merging speakers, for the source word `i` belongs to (one take can hold several sources in the editor). */
export interface SpeakerTools {
  /** The speakers of word `i`'s source, in the order first heard. */
  at: (i: number) => SpeakerView[];
  /** Saves the change; the fix, else the reason. */
  save: (i: number, change: SpeakerChange) => Promise<Fix | string>;
}

interface Step { label: string; fix: Fix }
/** The one button a notice can carry: Undo, or Redo after an undo. */
export interface NoticeAction { label: string; run: () => void }
export type Say = (text: string, action?: NoticeAction) => void;

/** Undo and redo over saved transcript fixes; every step is announced with its way back. */
export function useFixHistory(say: Say) {
  const state = useRef({ past: [] as Step[], future: [] as Step[], busy: false, say });
  state.current.say = say;

  const go = useCallback(async function go(dir: 'undo' | 'redo'): Promise<void> {
    const s = state.current;
    const from = dir === 'undo' ? s.past : s.future;
    const to = dir === 'undo' ? s.future : s.past;
    const step = from.pop();
    if (!step || s.busy) { if (step) from.push(step); return; }
    s.busy = true;
    const problem = await step.fix[dir]();
    s.busy = false;
    if (problem) { from.push(step); s.say(problem); return; }
    to.push(step);
    const back = dir === 'undo' ? 'redo' : 'undo';
    s.say(dir === 'undo' ? `Undone: ${step.label}` : step.label, { label: back === 'redo' ? 'Redo' : 'Undo', run: () => void go(back) });
  }, []);

  const push = useCallback((label: string, fix: Fix) => {
    const s = state.current;
    s.past.push({ label, fix });
    s.future = [];
    s.say(label, { label: 'Undo', run: () => void go('undo') });
  }, [go]);

  return { push, undo: useCallback(() => go('undo'), [go]), redo: useCallback(() => go('redo'), [go]) };
}
