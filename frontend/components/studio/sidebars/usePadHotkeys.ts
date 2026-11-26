'use client';

import { useEffect, useRef } from 'react';
import { padKeyAction } from '@/lib/audio/padKeys';
import { padCodes, type BoardPrefs } from '@/lib/audio/boardPrefs';

/**
 * Soundboard keys while the studio has focus: a pad's key plays (or stops)
 * that pad, the stop-all key stops every sound. Ignored while typing and in
 * dialogs, the same rule as StudioShortcuts.tsx; a key a scene uses wins over a
 * pad key without a modifier, as it does over the show keys.
 */

const typing = (e: KeyboardEvent) => Boolean((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], dialog'));

/** True while a key field is waiting for a key, so that press is not also played. */
export const keyCapture = { active: false };

export function usePadHotkeys({ enabled, prefs, sceneKeys, onPad, onStopAll }: {
  enabled: boolean; prefs: BoardPrefs; sceneKeys: readonly string[];
  onPad: (padId: string) => void; onStopAll: () => void;
}): void {
  const live = useRef({ prefs, sceneKeys, onPad, onStopAll });
  useEffect(() => { live.current = { prefs, sceneKeys, onPad, onStopAll }; }, [prefs, sceneKeys, onPad, onStopAll]);
  useEffect(() => {
    if (!enabled) return;
    const down = (e: KeyboardEvent) => {
      if (e.repeat || keyCapture.active || typing(e)) return;
      const c = live.current;
      const byCode = padCodes(c.prefs);
      const action = padKeyAction(e, c.prefs.modifier, Object.keys(byCode), c.prefs.stopAll, c.sceneKeys);
      if (!action) return;
      e.preventDefault();
      if (action.type === 'stopAll') c.onStopAll();
      else c.onPad(byCode[action.code]);
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [enabled]);
}
