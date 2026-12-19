/**
 * The editor's keyboard as data: every action, its keys in each preset, the
 * person's own changes, and conflict checks. The handling of each action is
 * in components/tape/edit/keys/actions.ts; the sheet that lists and rebinds
 * them is keys/ShortcutSheet.tsx.
 *
 * Research (docs/editor/EDITOR_GAPS_RESEARCH.md; Descript's request for custom
 * shortcuts has 176 votes): Premiere's Keyboard Shortcuts dialog and Final
 * Cut's Command Editor both start from a named set (Premiere ships Premiere,
 * Avid and Final Cut sets), show every command with its keys, and warn when a
 * key is already taken, offering to move it. Filmora and ChatCut offer a
 * Premiere-like preset for the same reason: people bring their hands from
 * another editor. So: two presets (Cue, Premiere-like), every action
 * rebindable, a key used twice is a conflict to resolve, and keys the browser
 * keeps for itself (close tab, new window, switch profile) cannot be taken;
 * the Premiere-like set moves Premiere's Cmd+Shift+M (previous marker) to
 * Alt+Shift+M for that reason.
 *
 * A combo is written `mod+shift+alt+key` in that order; `mod` is Cmd on a Mac
 * and Ctrl elsewhere. Keys are the browser's `KeyboardEvent.key`, lower case
 * for letters. Shift is part of the combo for letters and named keys only:
 * for other characters it is already in the character ('?' is Shift+/).
 * Checked by lib/edit/__checks__/timeline-workflow.check.mjs. Every function
 * takes the action list (default: the editor's), so the studio's keys
 * (lib/studio/studioKeymap.ts) use the same rules. The person's keys are kept
 * on their account (lib/keys/shortcutStore.ts; the server keeps a twin of
 * RESERVED in backend utils/shortcutPrefs.ts).
 */

export type PresetId = 'cue' | 'premiere';
export const PRESETS: ReadonlyArray<{ id: PresetId; name: string; about: string }> = [
  { id: 'cue', name: 'Cue', about: 'S splits, M marks, C adds a chapter.' },
  { id: 'premiere', name: 'Premiere-like', about: '⌘K splits, Shift+M and ⌥⇧M jump between markers, Delete lifts (leaves a gap), Shift+Delete ripple deletes, \\ fits the edit.' },
];

export interface Action { id: string; group: string; label: string; keys: Record<PresetId, string[]> }

const both = (...keys: string[]): Record<PresetId, string[]> => ({ cue: keys, premiere: keys });
const each = (cue: string[], premiere: string[]): Record<PresetId, string[]> => ({ cue, premiere });

export const ACTIONS: ReadonlyArray<Action> = [
  { id: 'play.toggle', group: 'Playback', label: 'Play or pause', keys: both(' ') },
  { id: 'play.forward', group: 'Playback', label: 'Play forward; again for 2x, 4x', keys: both('l') },
  { id: 'play.backward', group: 'Playback', label: 'Play backward; again for 2x, 4x', keys: both('j') },
  { id: 'play.stop', group: 'Playback', label: 'Stop', keys: both('k') },
  { id: 'step.back', group: 'Playback', label: 'One frame back', keys: both('arrowleft') },
  { id: 'step.forward', group: 'Playback', label: 'One frame forward', keys: both('arrowright') },
  { id: 'step.backSecond', group: 'Playback', label: 'One second back', keys: both('shift+arrowleft') },
  { id: 'step.forwardSecond', group: 'Playback', label: 'One second forward', keys: both('shift+arrowright') },
  { id: 'go.start', group: 'Playback', label: 'Start of the edit', keys: both('home') },
  { id: 'go.end', group: 'Playback', label: 'End of the edit', keys: both('end') },
  { id: 'go.prevCut', group: 'Playback', label: 'Previous cut', keys: both('arrowup') },
  { id: 'go.nextCut', group: 'Playback', label: 'Next cut', keys: both('arrowdown') },
  { id: 'edit.split', group: 'Editing', label: 'Split at the playhead (a selected sound splits alone)', keys: each(['s', 'mod+b'], ['mod+k']) },
  { id: 'edit.markIn', group: 'Editing', label: 'Start a range at the playhead', keys: both('i') },
  { id: 'edit.markOut', group: 'Editing', label: 'End a range at the playhead', keys: both('o') },
  // Premiere: Delete lifts (Clear) and Shift+Delete is Ripple Delete; Cue keeps Delete as the closing-up delete it always was.
  { id: 'edit.delete', group: 'Editing', label: 'Delete the selection; clips close up (ripple)', keys: each(['backspace', 'delete'], ['shift+backspace', 'shift+delete']) },
  { id: 'edit.lift', group: 'Editing', label: 'Lift: delete the selected clips leaving a gap (nothing after moves)', keys: each(['shift+backspace', 'shift+delete'], ['backspace', 'delete']) },
  { id: 'edit.nudgeEarlier', group: 'Editing', label: 'Move the selection earlier (a clip one place, others one frame)', keys: both('alt+arrowleft') },
  { id: 'edit.nudgeLater', group: 'Editing', label: 'Move the selection later (a clip one place, others one frame)', keys: both('alt+arrowright') },
  { id: 'edit.undo', group: 'Editing', label: 'Undo', keys: both('mod+z') },
  { id: 'edit.redo', group: 'Editing', label: 'Redo', keys: both('mod+shift+z') },
  // Premiere's Q, W and E; comma and period nudge an edit as in Final Cut and DaVinci; T, Y and U open the trimmer (lib/edit/trim.ts).
  { id: 'trim.startToPlayhead', group: 'Trimming', label: 'Trim the clip start to the playhead; what follows closes up', keys: both('q') },
  { id: 'trim.endToPlayhead', group: 'Trimming', label: 'Trim the clip end to the playhead; what follows closes up', keys: both('w') },
  { id: 'trim.startToPlayheadKeep', group: 'Trimming', label: 'Trim the clip start to the playhead; the clip before fills (length stays)', keys: both('alt+q') },
  { id: 'trim.endToPlayheadKeep', group: 'Trimming', label: 'Trim the clip end to the playhead; the clip after fills (length stays)', keys: both('alt+w') },
  { id: 'trim.extend', group: 'Trimming', label: 'Roll the nearest cut to the playhead', keys: both('e') },
  { id: 'trim.cutEarlier', group: 'Trimming', label: 'Roll the selected or nearest cut one frame earlier', keys: both(',') },
  { id: 'trim.cutLater', group: 'Trimming', label: 'Roll the selected or nearest cut one frame later', keys: both('.') },
  { id: 'trim.precision', group: 'Trimming', label: 'Precision trim the selected or nearest cut (two-up view)', keys: both('t') },
  { id: 'trim.slip', group: 'Trimming', label: 'Slip the selected clip (change which part of the footage it shows)', keys: both('y') },
  { id: 'trim.slide', group: 'Trimming', label: 'Slide the selected clip between its neighbours', keys: both('u') },
  { id: 'select.all', group: 'Selection', label: 'Select everything on the timeline', keys: both('mod+a') },
  { id: 'select.none', group: 'Selection', label: 'Clear the selection', keys: both('escape') },
  { id: 'edit.copy', group: 'Selection', label: 'Copy the selected clips, or layers, sounds and markers', keys: both('mod+c') },
  { id: 'edit.paste', group: 'Selection', label: 'Paste at the playhead (clips go in there; what follows moves later)', keys: both('mod+v') },
  { id: 'edit.duplicate', group: 'Selection', label: 'Duplicate the selection after itself', keys: both('mod+d') },
  { id: 'text.find', group: 'Selection', label: 'Find and replace in the transcript', keys: both('mod+f') },
  { id: 'order.forward', group: 'Added sources', label: 'Bring the selected layer forward', keys: both(']') },
  { id: 'order.backward', group: 'Added sources', label: 'Send the selected layer backward', keys: both('[') },
  { id: 'order.front', group: 'Added sources', label: 'Bring the selected layer to the front', keys: both('}') },
  { id: 'order.back', group: 'Added sources', label: 'Send the selected layer to the back', keys: both('{') },
  { id: 'marker.add', group: 'Markers and chapters', label: 'Add a marker at the playhead', keys: both('m') },
  { id: 'marker.next', group: 'Markers and chapters', label: 'Next marker or chapter', keys: each(["'"], ['shift+m']) },
  { id: 'marker.prev', group: 'Markers and chapters', label: 'Previous marker or chapter', keys: each([';'], ['alt+shift+m']) },
  { id: 'chapter.add', group: 'Markers and chapters', label: 'Start a chapter at the playhead', keys: each(['c'], []) },
  { id: 'view.zoomIn', group: 'Timeline', label: 'Zoom in', keys: both('=', '+') },
  { id: 'view.zoomOut', group: 'Timeline', label: 'Zoom out', keys: both('-', '_') },
  { id: 'view.fit', group: 'Timeline', label: 'Show the whole edit', keys: each(['shift+z'], ['\\']) },
  { id: 'help.keys', group: 'Timeline', label: 'Keyboard shortcuts', keys: both('?') },
  // Multicam (Final Cut, DaVinci): a number cuts to that angle at the playhead, Option+number switches the shot there with no cut.
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Action => ({ id: `angle.cut${n}`, group: 'Multicam', label: `Cut to camera ${n} at the playhead`, keys: both(String(n)) })),
  { id: 'angle.cut0', group: 'Multicam', label: 'Cut back to the layout at the playhead', keys: both('0') },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Action => ({ id: `angle.switch${n}`, group: 'Multicam', label: `Switch this shot to camera ${n} (no cut)`, keys: both(`alt+${n}`) })),
];

export const GROUPS = [...new Set(ACTIONS.map((a) => a.group))];

/** Keys the browser or the system keep; a page cannot reliably have them. */
export const RESERVED = new Set(['mod+w', 'mod+t', 'mod+n', 'mod+q', 'mod+r', 'mod+l', 'mod+shift+t', 'mod+shift+n', 'mod+shift+w', 'mod+tab', 'tab', 'shift+tab', 'mod+shift+r', 'mod+shift+m', 'mod+shift+a', 'f5']);
const MODIFIER_KEYS = new Set(['shift', 'control', 'alt', 'meta', 'os', 'capslock', 'dead', 'unidentified']);

/** What a key press is, as a combo; null for a press of a modifier alone. */
export function comboOf(e: { key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }): string | null {
  let key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  if (MODIFIER_KEYS.has(key)) return null;
  // Alt changes the character on a Mac (Alt+M is µ): use the key's place instead.
  if (e.altKey && e.code) {
    const letter = /^Key([A-Z])$/.exec(e.code);
    const digit = /^Digit(\d)$/.exec(e.code);
    if (letter) key = letter[1].toLowerCase(); else if (digit) key = digit[1];
  }
  if (key === 'spacebar') key = ' ';
  const named = key.length > 1 || /^[a-z]$/.test(key) || key === ' ';
  const parts: string[] = [];
  if (e.metaKey || e.ctrlKey) parts.push('mod');
  if (e.shiftKey && named) parts.push('shift');
  if (e.altKey) parts.push('alt');
  parts.push(key);
  return parts.join('+');
}

const NAMES: Record<string, string> = { ' ': 'Space', arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', backspace: 'Backspace', delete: 'Delete', escape: 'Esc', home: 'Home', end: 'End', enter: 'Enter', pageup: 'Page Up', pagedown: 'Page Down' };

/** How a combo is shown: ⌘⇧Z on a Mac, Ctrl+Shift+Z elsewhere. */
export function showCombo(combo: string, mac: boolean): string {
  const parts = combo === '+' ? ['+'] : combo.split(/\+(?!$)/);
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  const keyName = NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1));
  if (mac) return `${mods.includes('mod') ? '⌘' : ''}${mods.includes('alt') ? '⌥' : ''}${mods.includes('shift') ? '⇧' : ''}${keyName}`;
  return [...(mods.includes('mod') ? ['Ctrl'] : []), ...(mods.includes('alt') ? ['Alt'] : []), ...(mods.includes('shift') ? ['Shift'] : []), keyName].join('+');
}

/** The person's choice: a preset and the actions they changed (their full key list). */
export interface KeyPrefs { preset: PresetId; changed: Record<string, string[]> }
export const DEFAULT_PREFS: KeyPrefs = { preset: 'cue', changed: {} };

/** Every action's keys under these preferences. */
export function bindingsOf(prefs: KeyPrefs, actions: ReadonlyArray<Action> = ACTIONS): Map<string, string[]> {
  return new Map(actions.map((a) => [a.id, prefs.changed[a.id] ?? a.keys[prefs.preset]]));
}

/** Combo to action, for handling a key press. The first action listed wins a key that is (wrongly) used twice. */
export function lookupOf(bindings: Map<string, string[]>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [id, keys] of bindings) for (const k of keys) if (!out.has(k)) out.set(k, id);
  return out;
}

/** Keys used by more than one action: combo to the actions using it. */
export function conflictsOf(bindings: Map<string, string[]>): Map<string, string[]> {
  const users = new Map<string, string[]>();
  for (const [id, keys] of bindings) for (const k of keys) users.set(k, [...(users.get(k) ?? []), id]);
  return new Map([...users].filter(([, ids]) => ids.length > 1));
}

export type BindCheck = { ok: true } | { ok: false; reason: 'reserved' | 'taken'; by?: string; message: string };

/** Whether `combo` can be given to `actionId`: not kept by the browser, not used by another action. */
export function checkBind(bindings: Map<string, string[]>, actionId: string, combo: string, mac = true, actions: ReadonlyArray<Action> = ACTIONS): BindCheck {
  if (RESERVED.has(combo)) return { ok: false, reason: 'reserved', message: `${showCombo(combo, mac)} belongs to the browser. Pick another key.` };
  for (const [id, keys] of bindings) {
    if (id !== actionId && keys.includes(combo)) {
      const by = actions.find((a) => a.id === id);
      return { ok: false, reason: 'taken', by: id, message: `${showCombo(combo, mac)} is used by "${by?.label ?? id}".` };
    }
  }
  return { ok: true };
}

/** Preferences with `actionId` set to `keys`; `steal` takes `keys` away from any other action first. */
export function withKeys(prefs: KeyPrefs, actionId: string, keys: string[], steal = false, actions: ReadonlyArray<Action> = ACTIONS): KeyPrefs {
  const bindings = bindingsOf(prefs, actions);
  const changed = { ...prefs.changed, [actionId]: [...new Set(keys)] };
  if (steal) {
    for (const [id, own] of bindings) {
      if (id === actionId) continue;
      const kept = own.filter((k) => !keys.includes(k));
      if (kept.length !== own.length) changed[id] = kept;
    }
  }
  return tidy({ ...prefs, changed }, actions);
}

/** One action back to its preset keys. */
export function resetAction(prefs: KeyPrefs, actionId: string): KeyPrefs {
  const { [actionId]: _gone, ...rest } = prefs.changed;
  return { ...prefs, changed: rest };
}

/** Drops changes that equal the preset, so a preset switch carries only real changes. */
function tidy(prefs: KeyPrefs, actions: ReadonlyArray<Action> = ACTIONS): KeyPrefs {
  const changed: Record<string, string[]> = {};
  for (const a of actions) {
    const mine = prefs.changed[a.id];
    if (!mine) continue;
    const preset = a.keys[prefs.preset];
    if (mine.length !== preset.length || mine.some((k, i) => k !== preset[i])) changed[a.id] = mine;
  }
  return { preset: prefs.preset, changed };
}

/** Preferences read back from storage; anything unreadable falls back to the default. */
export function parsePrefs(raw: unknown, actions: ReadonlyArray<Action> = ACTIONS): KeyPrefs {
  if (!raw || typeof raw !== 'object') return DEFAULT_PREFS;
  const r = raw as { preset?: unknown; changed?: unknown };
  const preset: PresetId = r.preset === 'premiere' ? 'premiere' : 'cue';
  const changed: Record<string, string[]> = {};
  if (r.changed && typeof r.changed === 'object') {
    for (const a of actions) {
      const keys = (r.changed as Record<string, unknown>)[a.id];
      if (Array.isArray(keys)) changed[a.id] = keys.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length < 40 && !RESERVED.has(k)).slice(0, 4);
    }
  }
  return tidy({ preset, changed }, actions);
}
