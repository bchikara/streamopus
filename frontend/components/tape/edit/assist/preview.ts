'use client';

import { useSyncExternalStore } from 'react';
import type { AssistRange } from '@/lib/edit/assist';

/**
 * What the assistant is showing on the timeline right now: the stretches of
 * the take its chosen suggestions would cut (red) or clip (lime), in SOURCE
 * seconds. The panel writes it, the timeline reads it (timeline/Timeline.tsx
 * draws AssistMarks); nothing in the edit changes until Apply.
 */

export interface AssistPreview { cuts: AssistRange[]; clips: AssistRange[]; focus: string | null }
const EMPTY: AssistPreview = { cuts: [], clips: [], focus: null };
let current: AssistPreview = EMPTY;
const listeners = new Set<() => void>();

export function setAssistPreview(next: AssistPreview | null): void {
  current = next ?? EMPTY;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useAssistPreview = (): AssistPreview => useSyncExternalStore(subscribe, () => current, () => EMPTY);
