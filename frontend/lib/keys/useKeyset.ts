'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { bindingsOf, lookupOf, parsePrefs, showCombo, type Action, type KeyPrefs } from '@/lib/edit/keymap';
import { loadShortcuts, setShortcuts, shortcutState, subscribeShortcuts, type ShortcutSetId } from './shortcutStore';

/**
 * One set of the person's keys (the editor's or the studio's) as bindings,
 * a key-to-action lookup and `hint` for tooltips, read from the account
 * (lib/keys/shortcutStore.ts). Every place that shows a key reads `hint`, so
 * a rebind shows everywhere at once.
 */

export interface Keymap {
  prefs: KeyPrefs;
  setPrefs: (next: KeyPrefs) => void;
  /** The actions of this set, in list order. */
  actions: ReadonlyArray<Action>;
  /** Action id to its keys. */
  bindings: Map<string, string[]>;
  /** Combo to action id. */
  lookup: Map<string, string>;
  mac: boolean;
  /** The first key of an action as shown ("⌘K"), or '' when it has none. */
  hint: (actionId: string) => string;
  /** Set when the last save to the account failed. */
  saveError: string;
}

export function useKeyset(set: ShortcutSetId, actions: ReadonlyArray<Action>): Keymap {
  // The profile's user (the auth context's is only set at sign-in, not after a reload).
  const { user } = useUserProfile();
  const userId = user?.id || undefined;
  useEffect(() => { loadShortcuts(userId); }, [userId]);
  const store = useSyncExternalStore(subscribeShortcuts, shortcutState, shortcutState);
  const [mac, setMac] = useState(true);
  useEffect(() => { setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)); }, []);
  const raw = store.raw[set];
  const prefs = useMemo(() => parsePrefs(raw, actions), [raw, actions]);
  const setPrefs = useCallback((next: KeyPrefs) => setShortcuts(set, next), [set]);
  return useMemo(() => {
    const bindings = bindingsOf(prefs, actions);
    const lookup = lookupOf(bindings);
    const hint = (id: string) => { const k = bindings.get(id)?.[0]; return k ? showCombo(k, mac) : ''; };
    return { prefs, setPrefs, actions, bindings, lookup, mac, hint, saveError: store.error };
  }, [prefs, setPrefs, actions, mac, store.error]);
}
