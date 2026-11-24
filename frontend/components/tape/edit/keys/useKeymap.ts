'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/auth';
import { bindingsOf, DEFAULT_PREFS, lookupOf, parsePrefs, showCombo, type KeyPrefs } from '@/lib/edit/keymap';

/**
 * The person's editor keys. Stored in this browser under their account id
 * (decision): Cue has no per-user settings endpoint, and shortcuts belong to
 * a keyboard as much as to a person (a Mac and a Windows laptop want
 * different keys; Premiere keeps its shortcut files per machine for the same
 * reason). Each account on a shared computer has its own set. Moving them to
 * the account later only means swapping `read`/`write` for a REST call.
 */

export interface Keymap {
  prefs: KeyPrefs;
  setPrefs: (next: KeyPrefs) => void;
  /** Action id to its keys. */
  bindings: Map<string, string[]>;
  /** Combo to action id. */
  lookup: Map<string, string>;
  mac: boolean;
  /** The first key of an action as shown ("⌘K"), or '' when it has none. */
  hint: (actionId: string) => string;
}

const keyOf = (userId: string | undefined) => `cue-edit-keys:${userId ?? 'guest'}`;

function read(key: string): KeyPrefs {
  try { const raw = window.localStorage.getItem(key); return raw ? parsePrefs(JSON.parse(raw)) : DEFAULT_PREFS; } catch { return DEFAULT_PREFS; }
}
function write(key: string, prefs: KeyPrefs): void {
  try { window.localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* private window: this visit only */ }
}

export function useKeymap(): Keymap {
  const { user } = useAuth();
  const storeKey = keyOf(user?.id);
  const [prefs, setState] = useState<KeyPrefs>(DEFAULT_PREFS);
  const [mac, setMac] = useState(true);
  useEffect(() => { setState(read(storeKey)); }, [storeKey]);
  useEffect(() => { setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)); }, []);
  const setPrefs = useCallback((next: KeyPrefs) => { setState(next); write(storeKey, next); }, [storeKey]);
  return useMemo(() => {
    const bindings = bindingsOf(prefs);
    const lookup = lookupOf(bindings);
    const hint = (id: string) => { const k = bindings.get(id)?.[0]; return k ? showCombo(k, mac) : ''; };
    return { prefs, setPrefs, bindings, lookup, mac, hint };
  }, [prefs, setPrefs, mac]);
}
