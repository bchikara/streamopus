'use client';

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Plus, RotateCcw, Search, X } from 'lucide-react';
import { checkBind, comboOf, conflictsOf, DEFAULT_PREFS, PRESETS, resetAction, showCombo, withKeys, type Action } from '@/lib/edit/keymap';
import { BTN_SECONDARY, FOCUS, INPUT, KBD, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { Keymap } from '@/lib/keys/useKeyset';

/**
 * Every action of one key set with its keys, and the place to change them;
 * used by the editor's shortcut sheet and by Settings > Keyboard shortcuts.
 *
 * Patterns borrowed: VS Code's keybindings editor (search by name or key,
 * press the keys to record them, a key already used is named on the row,
 * reset one row), Descript's and Premiere's (start from a named set, every
 * command listed, a taken key can be moved here with one choice instead of a
 * warning box), and a reset-all that only shows when something changed.
 * Keys the browser keeps (close tab, new window) are refused in words. A
 * key just added goes first, so tooltips show the key the person chose.
 */

type Recording = { id: string; problem?: string; taken?: { combo: string; by: string } };

function Row({ action, keymap, recording, onRecord }: { action: Action; keymap: Keymap; recording: Recording | null; onRecord: (r: Recording | null) => void }) {
  const keys = keymap.bindings.get(action.id) ?? [];
  const conflicts = conflictsOf(keymap.bindings);
  const changed = Boolean(keymap.prefs.changed[action.id]);
  const live = recording?.id === action.id;
  const taken = live ? recording?.taken : undefined;
  const put = (next: string[], steal = false) => keymap.setPrefs(withKeys(keymap.prefs, action.id, next, steal, keymap.actions));
  const listen = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Tab') return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { onRecord(null); return; }
    const combo = comboOf(e);
    if (!combo) return;
    const check = checkBind(keymap.bindings, action.id, combo, keymap.mac, keymap.actions);
    if (check.ok) { put([combo, ...keys]); onRecord(null); return; }
    onRecord({ id: action.id, problem: check.message, ...(check.reason === 'taken' && check.by ? { taken: { combo, by: check.by } } : {}) });
  };
  return (
    <li data-testid="shortcut-row" data-action={action.id} className="grid grid-cols-[1fr_auto] items-start gap-3 px-3 py-2">
      <div className="min-w-0">
        <p className="text-[13px] text-[#2B2E33]">{action.label}</p>
        {live && recording?.problem && (
          <p role="alert" className="mt-1 text-[12px] text-[#7A1A0B]">
            {recording.problem}{' '}
            {taken && <button type="button" data-testid="shortcut-steal" onClick={() => { put([taken.combo, ...keys], true); onRecord(null); }} className={`font-semibold underline ${FOCUS}`}>Use it here instead</button>}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1">
        {keys.length === 0 && !live && <span className="text-[12px] text-[#6B6F76]">Not set</span>}
        {keys.map((k) => (
          <span key={k} data-testid="shortcut-key" className={`${KBD} inline-flex items-center gap-1 ${conflicts.has(k) ? '!border-[#FF3B1F] !text-[#7A1A0B]' : ''}`} title={conflicts.has(k) ? 'This key is used by another action too' : undefined}>
            {showCombo(k, keymap.mac)}
            <button type="button" onClick={() => put(keys.filter((x) => x !== k))} aria-label={`Remove ${showCombo(k, keymap.mac)} from ${action.label}`} className={`-mr-0.5 rounded text-[#6B6F76] hover:text-black ${FOCUS}`}><X size={11} aria-hidden /></button>
          </span>
        ))}
        <button type="button" data-testid="shortcut-record" onClick={() => onRecord(live ? null : { id: action.id })} onKeyDown={live ? listen : undefined} onBlur={() => { if (live && !recording?.problem) onRecord(null); }}
          aria-label={live ? `Press the keys for ${action.label}. Esc to stop.` : `Add a key for ${action.label}`}
          className={`inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[12px] ${live ? 'border-black bg-[#C7F000] font-medium' : 'border-dashed border-[#C9CDD2] text-[#6B6F76] hover:border-black hover:text-black'} ${FOCUS}`}>
          {live ? 'Press keys…' : <><Plus size={11} aria-hidden /> Key</>}
        </button>
        {changed && <button type="button" data-testid="shortcut-reset" onClick={() => keymap.setPrefs(resetAction(keymap.prefs, action.id))} aria-label={`Reset ${action.label}`} title="Back to the default keys" className={`grid h-6 w-6 place-items-center rounded-md text-[#6B6F76] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`}><RotateCcw size={12} aria-hidden /></button>}
      </div>
    </li>
  );
}

/** `presets`: offer the Cue / Premiere-like sets (the editor); `onRecording` tells a parent dialog a row is listening (its Escape then stops recording). */
export function ShortcutList({ keymap, presets = false, onRecording }: { keymap: Keymap; presets?: boolean; onRecording?: (on: boolean) => void }) {
  const [query, setQuery] = useState('');
  const [recording, setRecording] = useState<Recording | null>(null);
  useEffect(() => { onRecording?.(Boolean(recording)); }, [recording, onRecording]);
  // Focus follows a row that starts recording, so its key press lands on it.
  useEffect(() => { if (recording && !recording.problem) document.querySelector<HTMLButtonElement>(`[data-action="${recording.id}"] [data-testid="shortcut-record"]`)?.focus(); }, [recording]);
  const q = query.trim().toLowerCase();
  const shown = useMemo(() => keymap.actions.filter((a) => !q || a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q) || (keymap.bindings.get(a.id) ?? []).some((k) => showCombo(k, keymap.mac).toLowerCase().includes(q))), [q, keymap]);
  const groups = useMemo(() => [...new Set(keymap.actions.map((a) => a.group))], [keymap.actions]);
  const conflicts = conflictsOf(keymap.bindings).size;
  const changedCount = Object.keys(keymap.prefs.changed).length;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        {presets && (
          <div role="radiogroup" aria-label="Preset" className={SEGMENTED}>
            {PRESETS.map((p) => <button key={p.id} type="button" role="radio" aria-checked={keymap.prefs.preset === p.id} title={p.about} onClick={() => keymap.setPrefs({ ...keymap.prefs, preset: p.id })} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{p.name}</button>)}
          </div>
        )}
        <label className="relative min-w-[200px] flex-1">
          <Search size={14} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6B6F76]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search actions or keys" aria-label="Search actions or keys" className={`${INPUT} !py-1.5 !pl-8 !text-[13px]`} />
        </label>
        {changedCount > 0 && <button type="button" data-testid="shortcut-reset-all" onClick={() => keymap.setPrefs({ ...DEFAULT_PREFS, preset: keymap.prefs.preset })} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><RotateCcw size={13} aria-hidden /> Reset all ({changedCount})</button>}
      </div>
      <p className="mt-2 text-[12px] text-[#6B6F76]">
        {presets ? `${PRESETS.find((p) => p.id === keymap.prefs.preset)?.about ?? ''} ` : ''}Saved to your account, so they follow you to any computer.
        {conflicts > 0 ? ` ${conflicts === 1 ? 'One key is' : `${conflicts} keys are`} used twice (outlined red): the first action in the list gets it.` : ''}
      </p>
      {keymap.saveError && <p role="alert" className="mt-1 text-[12px] text-[#7A1A0B]">{keymap.saveError}</p>}
      <div className="mt-3">
        {groups.map((g) => {
          const rows = shown.filter((a) => a.group === g);
          if (!rows.length) return null;
          return (
            <section key={g} aria-label={g} className="mb-4">
              <h3 className="mb-1.5 text-[13px] font-semibold text-[#6B6F76]">{g}</h3>
              <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black bg-white">
                {rows.map((a) => <Row key={a.id} action={a} keymap={keymap} recording={recording} onRecord={setRecording} />)}
              </ul>
            </section>
          );
        })}
        {shown.length === 0 && <p className="py-6 text-center text-[13px] text-[#6B6F76]">No action matches “{query}”.</p>}
      </div>
    </div>
  );
}
