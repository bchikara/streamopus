'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { FRAME_SEC } from '@/lib/edit/doc';
import type { Editor } from './editor';
import { copyToClipboard, deleteOverlay, deleteSection, duplicateOverlay, orderOverlay, pasteOverlay } from './overlays/ops';
import type { TimelineView } from './timeline/useTimelineView';
import { deleteSound, duplicateSound, splitSoundAtPlayhead } from './sound/ops';
import { removeTransition } from './transitions/ops';

/**
 * The editor's keyboard (listed for people in shortcuts.ts). Keys do nothing
 * while typing in a field or while a dialog is open. Space always plays or
 * pauses, even with a button focused (Premiere, Descript): otherwise the
 * last-clicked tool would fire again instead.
 */

const TYPING = 'input:not([type="range"]), textarea, select, [contenteditable="true"]';

/** Keys for the overlay or layout section that is selected. */
function handleAdded(e: KeyboardEvent, editor: Editor, key: string, mod: boolean): boolean {
  const sel = editor.selection;
  if (mod && key === 'v' && !e.shiftKey) { pasteOverlay(editor); return true; }
  if (sel?.kind === 'layout' && !mod && (key === 'Backspace' || key === 'Delete')) { deleteSection(editor, sel.id); return true; }
  if (sel?.kind === 'join' && !mod && (key === 'Backspace' || key === 'Delete')) { removeTransition(editor, sel.id); return true; }
  // A selected sound: Delete, Cmd/Ctrl+D, and S splits the sound alone (Riverside: with a track selected, split cuts that track).
  if (sel?.kind === 'sound') {
    if (!mod && (key === 'Backspace' || key === 'Delete')) { deleteSound(editor, sel.id); return true; }
    if (mod && key === 'd') { duplicateSound(editor, sel.id); return true; }
    if (!mod && !e.altKey && key === 's' && splitSoundAtPlayhead(editor, sel.id)) return true;
  }
  if (sel?.kind !== 'overlay') return false;
  if (mod && key === 'd') { duplicateOverlay(editor, sel.id); return true; }
  if (mod && key === 'c') { copyToClipboard(editor, sel.id); return true; }
  if (mod) return false;
  if (key === 'Backspace' || key === 'Delete') { deleteOverlay(editor, sel.id); return true; }
  if (key === ']') { orderOverlay(editor, sel.id, e.shiftKey ? 'front' : 'forward'); return true; }
  if (key === '[') { orderOverlay(editor, sel.id, e.shiftKey ? 'back' : 'backward'); return true; }
  return false;
}

function handle(e: KeyboardEvent, editor: Editor, view: TimelineView | null, onHelp: () => void): boolean {
  const { player, ops, store, select } = editor;
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (mod && key === 'z') { if (e.shiftKey) store.redo(); else store.undo(); return true; }
  if (handleAdded(e, editor, key, mod)) return true;
  if (mod && key === 'b') { ops.split(); return true; }
  if (mod) return false;
  if (e.altKey && (key === 'ArrowLeft' || key === 'ArrowRight')) { ops.nudgeClip(key === 'ArrowLeft' ? -1 : 1); return true; }
  if (e.altKey) return false;
  switch (key) {
    case ' ': player.toggle(); return true;
    case 'k': player.pause(); return true;
    case 'l': player.shuttle(1); return true;
    case 'j': player.shuttle(-1); return true;
    case 'ArrowLeft': player.step(e.shiftKey ? -1 : -FRAME_SEC); return true;
    case 'ArrowRight': player.step(e.shiftKey ? 1 : FRAME_SEC); return true;
    case 'Home': player.pause(); player.seek(0); return true;
    case 'End': player.pause(); player.seek(player.length); return true;
    case 's': ops.split(); return true;
    case 'i': ops.mark('in'); return true;
    case 'o': ops.mark('out'); return true;
    case 'Backspace': case 'Delete': ops.remove(); return true;
    case 'Escape': select(null); return true;
    case '=': case '+': view?.zoomBy(1.5); return true;
    case '-': case '_': view?.zoomBy(1 / 1.5); return true;
    case 'z': if (e.shiftKey) { view?.fit(); return true; } return false;
    case '?': onHelp(); return true;
    default: return false;
  }
}

export function useEditorKeys(editor: Editor | null, view: RefObject<TimelineView | null>, onHelp: () => void, paused: boolean) {
  const live = useRef({ editor, onHelp });
  live.current = { editor, onHelp };
  useEffect(() => {
    if (paused) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : document.body;
      const now = live.current;
      if (!now.editor || target.closest(TYPING) || target.closest('[role="dialog"], [role="alertdialog"]')) return;
      // A focused slider keeps its own arrow keys (volume, zoom).
      if (target.closest('input[type="range"]') && e.key.startsWith('Arrow')) return;
      if (handle(e, now.editor, view.current, now.onHelp)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paused, view]);
}
