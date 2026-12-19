/**
 * A person's keyboard shortcuts as stored on the server (models/UserPrefs.ts
 * `shortcuts`): per set (the editor, the studio) a preset and the actions
 * they changed, each with its full key list. The frontend owns the list of
 * actions and their defaults (lib/edit/keymap.ts, lib/studio/studioKeymap.ts);
 * the server only keeps the shape safe: known sets, action ids and combos
 * of the frontend's form (`mod+shift+alt+key`), a few keys per action, and
 * never a key the browser or the system keeps for itself. RESERVED is the
 * twin of keymap.ts RESERVED. Pure (checked by
 * services/shortcuts/__checks__/prefs-whatsnew-db.check.ts).
 */

export const SHORTCUT_SETS = ['editor', 'studio'] as const;
export type ShortcutSet = (typeof SHORTCUT_SETS)[number];

export interface StoredKeyPrefs { preset: 'cue' | 'premiere'; changed: Record<string, string[]> }

/** Keys the browser or the system keep; a page cannot reliably have them. */
export const RESERVED = new Set(['mod+w', 'mod+t', 'mod+n', 'mod+q', 'mod+r', 'mod+l', 'mod+shift+t', 'mod+shift+n', 'mod+shift+w', 'mod+tab', 'tab', 'shift+tab', 'mod+shift+r', 'mod+shift+m', 'mod+shift+a', 'f5']);

const ACTION_ID = /^[a-z]{2,20}\.[a-zA-Z0-9]{1,30}$/;
const COMBO = /^((mod|shift|alt)\+){0,3}([^\s+]|\+|[a-z0-9]{2,12}| )$/;
const MAX_ACTIONS = 150;
const MAX_KEYS = 4;

export const isShortcutSet = (v: unknown): v is ShortcutSet => typeof v === 'string' && (SHORTCUT_SETS as readonly string[]).includes(v);

export const validCombo = (k: unknown): k is string => typeof k === 'string' && k.length <= 40 && COMBO.test(k) && !RESERVED.has(k);

/** The preferences as received, or the reason they cannot be saved. */
export function readKeyPrefs(raw: unknown): StoredKeyPrefs | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Send the shortcuts as {preset, changed}.';
  const r = raw as { preset?: unknown; changed?: unknown };
  if (r.preset !== undefined && r.preset !== 'cue' && r.preset !== 'premiere') return 'Unknown shortcut preset.';
  const changedRaw = r.changed ?? {};
  if (!changedRaw || typeof changedRaw !== 'object' || Array.isArray(changedRaw)) return 'Send the changed keys as an object.';
  const entries = Object.entries(changedRaw as Record<string, unknown>);
  if (entries.length > MAX_ACTIONS) return 'Too many changed shortcuts.';
  const changed: Record<string, string[]> = {};
  for (const [id, keys] of entries) {
    if (!ACTION_ID.test(id)) return 'Unknown shortcut action.';
    if (!Array.isArray(keys) || keys.length > MAX_KEYS) return `Give each action at most ${MAX_KEYS} keys.`;
    const bad = keys.find((k) => !validCombo(k));
    if (bad !== undefined) return typeof bad === 'string' && RESERVED.has(bad) ? 'That key belongs to the browser. Pick another.' : 'One of the keys cannot be read.';
    changed[id] = [...new Set(keys as string[])];
  }
  return { preset: r.preset === 'premiere' ? 'premiere' : 'cue', changed };
}

/** What is stored, cleaned again on the way out (an older row never sends a key that is now refused). */
export function storedKeyPrefs(raw: unknown): StoredKeyPrefs | null {
  if (!raw) return null;
  const r = readKeyPrefs(raw);
  return typeof r === 'string' ? null : r;
}
