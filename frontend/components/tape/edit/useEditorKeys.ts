'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { comboOf } from '@/lib/edit/keymap';
import type { Editor } from './editor';
import { runAction } from './keys/actions';
import { trimKey } from './trim/session';
import type { TimelineView } from './timeline/useTimelineView';

/**
 * The editor's keyboard. Which key does what is data (lib/edit/keymap.ts,
 * the person's own set from keys/useKeymap.ts, listed and rebound in
 * keys/ShortcutSheet.tsx); what each action does is keys/actions.ts. Keys do
 * nothing while typing in a field or while a dialog is open. Space always
 * plays or pauses, even with a button focused (Premiere, Descript): otherwise
 * the last-clicked tool would fire again instead.
 */

const SLIDER_KEY = /^(Arrow|Home$|End$|PageUp$|PageDown$)/;
const TYPING = 'input:not([type="range"]), textarea, select, [contenteditable="true"]';

export function useEditorKeys(editor: Editor | null, view: RefObject<TimelineView | null>, onHelp: () => void, paused: boolean) {
  const live = useRef({ editor, onHelp });
  live.current = { editor, onHelp };
  useEffect(() => {
    if (paused) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : document.body;
      const now = live.current;
      if (!now.editor || target.closest(TYPING) || target.closest('[role="dialog"], [role="alertdialog"]')) return;
      // A focused slider keeps its own keys (volume, zoom, strength): arrows, Home/End, Page Up/Down (WAI-ARIA slider).
      if (target.closest('input[type="range"]') && SLIDER_KEY.test(e.key)) return;
      // An open trimmer has the frame-step keys, Enter and Escape (trim/session.ts).
      if (trimKey(now.editor, e)) { e.preventDefault(); return; }
      const combo = comboOf(e);
      const action = combo ? now.editor.keys.lookup.get(combo) : undefined;
      if (action && runAction(action, { editor: now.editor, view: view.current, onHelp: now.onHelp })) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paused, view]);
}
