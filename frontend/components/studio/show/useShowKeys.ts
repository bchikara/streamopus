'use client';

import { useEffect, useRef } from 'react';
import type { ShowState } from '@/lib/stage/show';
import type { ShowAction } from './useStudioShow';

/**
 * Show keys for the host and producers (Streamlabs / vMix hotkeys, the
 * research panel's F, L, G, S): F fires the last moment, L shows the last
 * lower third (Shift+L hides it), G toggles clean feed, S starts or pauses
 * the countdown. M, V, H, K and Space stay with StudioShortcuts; a key a
 * scene uses as its hotkey keeps switching scenes. Ignored while typing.
 */

export const SHOW_KEY_ROWS: Array<[string, string]> = [
  ['F', 'Fire the last moment'],
  ['L', 'Show the last lower third'],
  ['Shift + L', 'Hide the lower third'],
  ['G', 'Clean feed on or off (hide overlays)'],
  ['S', 'Start or pause the countdown'],
];

const typing = (e: KeyboardEvent) => Boolean((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], dialog'));

/** Which action a key press asks for, or null. Pure, so the key map is checkable. */
export function showKeyAction(key: string, shift: boolean, show: ShowState | null, sceneKeys: string[]): ShowAction | null {
  const k = key.toLowerCase();
  if (sceneKeys.includes(k)) return null;
  if (k === 'f') return show?.lastMoment ? { type: 'moment' } : null;
  if (k === 'l') return shift ? { type: 'lowerThirdHide' } : show?.lowerThird ? { type: 'lowerThird' } : null;
  if (k === 'g') return { type: 'clean', on: !show?.clean };
  if (k === 's' && !shift) return { type: 'countdown', op: 'toggle' };
  return null;
}

export function useShowKeys({ enabled, show, sceneKeys, run }: { enabled: boolean; show: ShowState | null; sceneKeys: string[]; run: (a: ShowAction) => unknown }): void {
  const live = useRef({ show, sceneKeys, run });
  useEffect(() => { live.current = { show, sceneKeys, run }; }, [show, sceneKeys, run]);
  useEffect(() => {
    if (!enabled) return;
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e)) return;
      const action = showKeyAction(e.key, e.shiftKey, live.current.show, live.current.sceneKeys);
      if (!action) return;
      e.preventDefault();
      void live.current.run(action);
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [enabled]);
}
