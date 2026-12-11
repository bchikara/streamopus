'use client';

import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { DIALOG, FOCUS, KBD } from '@/components/tape/ui';
import { focusables } from '@/lib/a11y/useFocusScope';
import type { Keymap } from './useKeymap';
import { ShortcutList } from './ShortcutList';

/**
 * Every editor action with its keys, and the place to change them (the list
 * itself is ShortcutList.tsx, shared with Settings > Keyboard shortcuts).
 *
 * Patterns borrowed: Premiere's Keyboard Shortcuts dialog and Final Cut's
 * Command Editor (start from a named set, every command listed, a key already
 * taken is flagged and can be moved), VS Code's keybindings editor (search by
 * name or key, press the keys to record them, reset one row). A conflict is
 * shown on the row with a plain choice (use it here, or keep it where it is)
 * instead of a warning box. Mouse gestures that cannot be rebound are listed
 * at the end so this stays the one list of what the editor understands.
 */

const GESTURES: Array<[string, string]> = [
  ['Click an item', 'Pick it; Shift-click picks a run, ⌘/Ctrl-click adds or removes one'],
  ['Drag on empty timeline', 'Draw a box to pick everything it touches'],
  ['Drag across clips', 'Select a range of time'],
  ['Drag a clip’s top bar', 'Move the clip'],
  ['Drag a clip’s edge', 'Trim (hold ⌘ to not snap)'],
  ['Drag a picked layer or sound', 'Move every picked layer, sound and marker together'],
  ['Double click a marker or chapter', 'Name it (markers: colour too)'],
  ['⌘ + scroll', 'Zoom at the pointer'],
  ['Transcript: Delete / R', 'Remove the selected words / bring them back'],
];

/** Tab and Shift+Tab stay inside the sheet (it is modal). */
function trapTab(e: KeyboardEvent<HTMLDivElement>): void {
  if (e.key !== 'Tab') return;
  const items = focusables(e.currentTarget);
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

export function ShortcutSheet({ keymap, onClose }: { keymap: Keymap; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  const [recording, setRecording] = useState(false);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => before?.focus?.();
  }, []);
  // Escape closes the sheet wherever focus is: a reset button disappears once nothing is changed, and focus then
  // falls to the page, where the dialog's own key handler would never hear it. While a row records, Escape stops it.
  useEffect(() => {
    if (recording) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-6" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" data-testid="shortcut-sheet" onKeyDown={trapTab}
        className={`${DIALOG} flex max-h-full w-full max-w-[880px] flex-col p-6`}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-tape-display text-[22px] font-medium tracking-[-0.02em]">Keyboard shortcuts</h2>
          <button ref={close} type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-[10px] hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} aria-hidden /></button>
        </div>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
          <ShortcutList keymap={keymap} presets onRecording={setRecording} />
          <section aria-label="Mouse" className="mb-2">
            <h3 className="mb-1.5 text-[13px] font-semibold text-[#6B6F76]">Mouse and transcript</h3>
            <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-2 px-1 text-[13px]">
              {GESTURES.map(([k, v]) => <Fragment key={k}><dt><kbd className={KBD}>{k}</kbd></dt><dd className="text-[#2B2E33]">{v}</dd></Fragment>)}
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
