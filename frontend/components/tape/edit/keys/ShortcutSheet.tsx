'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Plus, RotateCcw, Search, X } from 'lucide-react';
import { ACTIONS, checkBind, comboOf, conflictsOf, DEFAULT_PREFS, GROUPS, PRESETS, resetAction, showCombo, withKeys, type Action } from '@/lib/edit/keymap';
import { BTN_SECONDARY, DIALOG, FOCUS, INPUT, KBD, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { focusables } from '@/lib/a11y/useFocusScope';
import type { Keymap } from './useKeymap';

/**
 * Every editor action with its keys, and the place to change them.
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

type Recording = { id: string; problem?: string; taken?: { combo: string; by: string } };

function Row({ action, keymap, recording, onRecord }: { action: Action; keymap: Keymap; recording: Recording | null; onRecord: (r: Recording | null) => void }) {
  const keys = keymap.bindings.get(action.id) ?? [];
  const conflicts = conflictsOf(keymap.bindings);
  const changed = Boolean(keymap.prefs.changed[action.id]);
  const live = recording?.id === action.id;
  const taken = live ? recording?.taken : undefined;
  const remove = (k: string) => keymap.setPrefs(withKeys(keymap.prefs, action.id, keys.filter((x) => x !== k)));
  const listen = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Tab') return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { onRecord(null); return; }
    const combo = comboOf(e);
    if (!combo) return;
    const check = checkBind(keymap.bindings, action.id, combo, keymap.mac);
    if (check.ok) { keymap.setPrefs(withKeys(keymap.prefs, action.id, [...keys, combo])); onRecord(null); return; }
    onRecord({ id: action.id, problem: check.message, ...(check.reason === 'taken' && check.by ? { taken: { combo, by: check.by } } : {}) });
  };
  return (
    <li data-testid="shortcut-row" data-action={action.id} className="grid grid-cols-[1fr_auto] items-start gap-3 px-3 py-2">
      <div className="min-w-0">
        <p className="text-[13px] text-[#2B2E33]">{action.label}</p>
        {live && recording?.problem && (
          <p role="alert" className="mt-1 text-[12px] text-[#7A1A0B]">
            {recording.problem}{' '}
            {taken && <button type="button" data-testid="shortcut-steal" onClick={() => { keymap.setPrefs(withKeys(keymap.prefs, action.id, [...keys, taken.combo], true)); onRecord(null); }} className={`font-semibold underline ${FOCUS}`}>Use it here instead</button>}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1">
        {keys.length === 0 && !live && <span className="text-[12px] text-[#6B6F76]">Not set</span>}
        {keys.map((k) => (
          <span key={k} className={`${KBD} inline-flex items-center gap-1 ${conflicts.has(k) ? '!border-[#FF3B1F] !text-[#7A1A0B]' : ''}`} title={conflicts.has(k) ? 'This key is used by another action too' : undefined}>
            {showCombo(k, keymap.mac)}
            <button type="button" onClick={() => remove(k)} aria-label={`Remove ${showCombo(k, keymap.mac)} from ${action.label}`} className={`-mr-0.5 rounded text-[#6B6F76] hover:text-black ${FOCUS}`}><X size={11} aria-hidden /></button>
          </span>
        ))}
        <button type="button" data-testid="shortcut-record" onClick={() => onRecord(live ? null : { id: action.id })} onKeyDown={live ? listen : undefined} onBlur={() => { if (live && !recording?.problem) onRecord(null); }}
          aria-label={live ? `Press the keys for ${action.label}. Esc to stop.` : `Add a key for ${action.label}`}
          className={`inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[12px] ${live ? 'border-black bg-[#C7F000] font-medium' : 'border-dashed border-[#C9CDD2] text-[#6B6F76] hover:border-black hover:text-black'} ${FOCUS}`}>
          {live ? 'Press keys…' : <><Plus size={11} aria-hidden /> Key</>}
        </button>
        {changed && <button type="button" onClick={() => keymap.setPrefs(resetAction(keymap.prefs, action.id))} aria-label={`Reset ${action.label}`} title="Back to the preset's keys" className={`grid h-6 w-6 place-items-center rounded-md text-[#6B6F76] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`}><RotateCcw size={12} aria-hidden /></button>}
      </div>
    </li>
  );
}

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
  const [query, setQuery] = useState('');
  const [recording, setRecording] = useState<Recording | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => before?.focus?.();
  }, []);
  // Escape closes the sheet wherever focus is: a reset button disappears once nothing is changed, and focus then
  // falls to the page, where the dialog's own key handler would never hear it.
  useEffect(() => {
    if (recording) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, onClose]);
  // Focus follows a row that starts recording, so its key press lands on it.
  useEffect(() => { if (recording && !recording.problem) document.querySelector<HTMLButtonElement>(`[data-action="${recording.id}"] [data-testid="shortcut-record"]`)?.focus(); }, [recording]);
  const q = query.trim().toLowerCase();
  const shown = useMemo(() => ACTIONS.filter((a) => !q || a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q) || (keymap.bindings.get(a.id) ?? []).some((k) => showCombo(k, keymap.mac).toLowerCase().includes(q))), [q, keymap]);
  const conflicts = conflictsOf(keymap.bindings).size;
  const changedCount = Object.keys(keymap.prefs.changed).length;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-6" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" data-testid="shortcut-sheet" onKeyDown={trapTab}
        className={`${DIALOG} flex max-h-full w-full max-w-[880px] flex-col p-6`}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-tape-display text-[22px] font-medium tracking-[-0.02em]">Keyboard shortcuts</h2>
          <button ref={close} type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-[10px] hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} aria-hidden /></button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label="Preset" className={SEGMENTED}>
            {PRESETS.map((p) => <button key={p.id} type="button" role="radio" aria-checked={keymap.prefs.preset === p.id} title={p.about} onClick={() => keymap.setPrefs({ ...keymap.prefs, preset: p.id })} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{p.name}</button>)}
          </div>
          <label className="relative min-w-[200px] flex-1">
            <Search size={14} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6B6F76]" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search actions or keys" aria-label="Search actions or keys" className={`${INPUT} !py-1.5 !pl-8 !text-[13px]`} />
          </label>
          {changedCount > 0 && <button type="button" onClick={() => keymap.setPrefs({ ...DEFAULT_PREFS, preset: keymap.prefs.preset })} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><RotateCcw size={13} aria-hidden /> Reset all ({changedCount})</button>}
        </div>
        <p className="mt-2 text-[12px] text-[#6B6F76]">{PRESETS.find((p) => p.id === keymap.prefs.preset)?.about} Your keys are kept in this browser for your account.{conflicts > 0 ? ` ${conflicts === 1 ? 'One key is' : `${conflicts} keys are`} used twice (outlined red): the first action in the list gets it.` : ''}</p>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
          {GROUPS.map((g) => {
            const rows = shown.filter((a) => a.group === g);
            if (!rows.length) return null;
            return (
              <section key={g} aria-label={g} className="mb-4">
                <h3 className="mb-1.5 text-[13px] font-semibold text-[#6B6F76]">{g}</h3>
                <ul className="divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black bg-white">
                  {rows.map((a) => <Row key={a.id} action={a} keymap={keymap} recording={recording} onRecord={setRecording} />)}
                </ul>
              </section>
            );
          })}
          {!q && (
            <section aria-label="Mouse" className="mb-2">
              <h3 className="mb-1.5 text-[13px] font-semibold text-[#6B6F76]">Mouse and transcript</h3>
              <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-2 px-1 text-[13px]">
                {GESTURES.map(([k, v]) => <Fragment key={k}><dt><kbd className={KBD}>{k}</kbd></dt><dd className="text-[#2B2E33]">{v}</dd></Fragment>)}
              </dl>
            </section>
          )}
          {shown.length === 0 && <p className="py-6 text-center text-[13px] text-[#6B6F76]">No action matches “{query}”.</p>}
        </div>
      </div>
    </div>
  );
}
