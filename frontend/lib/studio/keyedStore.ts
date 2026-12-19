/**
 * A Map held outside React with a listener per key, so a reader of one entry
 * re-renders only when that entry changes (one guest's mute re-renders their
 * tile and audio control, not the studio). Used for the studio's participants
 * and per-source volume settings (contexts/studioStores.ts). Pure: no React,
 * so lib/studio/__checks__/participants-store.check.mjs runs it in Node.
 *
 * Entries are compared by reference: a writer that keeps an unchanged entry's
 * object (every updater in ResilientStudioContext and useStudioParticipantSync
 * spreads only the entry it changes) notifies nobody for it.
 *
 * Large meetings (docs/LARGE_MEETINGS.md section 6): `setKey` changes one entry
 * without copying or comparing the whole map, and the whole map handed to
 * readers is made lazily, once per read after a change, not once per change.
 * A burst of 300 mute changes costs 300 small writes and one copy at render,
 * not 300 copies and 300 full comparisons.
 */

export type Listener = () => void;

export interface KeyedStore<V> {
  /** The whole map. A new Map object after every change, the same one otherwise. */
  all(): ReadonlyMap<string, V>;
  get(key: string): V | undefined;
  /** The keys in insertion order. The same array until a key is added or removed. */
  keys(): readonly string[];
  /** Replace the map; listeners of changed keys, the key list (when it changed) and the whole map hear it. */
  set(next: ReadonlyMap<string, V>): void;
  /** One entry: a new value, or undefined to remove it. The same value (by reference) is a no-op. */
  setKey(key: string, value: V | undefined): void;
  /** setState-style: a new map, or a function of the current one. Returning the same map is a no-op. */
  update(change: ReadonlyMap<string, V> | ((cur: ReadonlyMap<string, V>) => ReadonlyMap<string, V>)): void;
  subscribeKey(key: string, fn: Listener): () => void;
  subscribeKeys(fn: Listener): () => void;
  subscribe(fn: Listener): () => void;
}

function sameKeys(a: readonly string[], b: ReadonlyMap<string, unknown>): boolean {
  if (a.length !== b.size) return false;
  let i = 0;
  for (const k of b.keys()) { if (a[i++] !== k) return false; }
  return true;
}

export function createKeyedStore<V>(initial?: ReadonlyMap<string, V>): KeyedStore<V> {
  // `live` is written in place; `snap` is the map readers get, made again only after a change.
  let live = new Map<string, V>(initial ?? []);
  let snap: ReadonlyMap<string, V> | null = null;
  let keyList: readonly string[] = Array.from(live.keys());
  const byKey = new Map<string, Set<Listener>>();
  const keyListeners = new Set<Listener>();
  const anyListeners = new Set<Listener>();

  const notifyKey = (key: string) => byKey.get(key)?.forEach((fn) => fn());
  const all = (): ReadonlyMap<string, V> => { if (!snap) snap = new Map(live); return snap; };

  const set = (next: ReadonlyMap<string, V>) => {
    if (next === snap) return;
    const changed: string[] = [];
    for (const [k, v] of next) { if (live.get(k) !== v || !live.has(k)) changed.push(k); }
    for (const k of live.keys()) { if (!next.has(k)) changed.push(k); }
    const keysChanged = !sameKeys(keyList, next);
    if (changed.length === 0 && !keysChanged) return;
    // Own copy, so a caller mutating the Map it passed in cannot change what readers see.
    live = new Map(next);
    snap = null;
    if (keysChanged) keyList = Array.from(live.keys());
    changed.forEach(notifyKey);
    if (keysChanged) keyListeners.forEach((fn) => fn());
    anyListeners.forEach((fn) => fn());
  };

  const setKey = (key: string, value: V | undefined) => {
    const had = live.has(key);
    if (value === undefined) {
      if (!had) return;
      live.delete(key);
      keyList = keyList.filter((k) => k !== key);
    } else {
      if (had && live.get(key) === value) return;
      live.set(key, value);
      if (!had) keyList = [...keyList, key];
    }
    snap = null;
    notifyKey(key);
    if (!had || value === undefined) keyListeners.forEach((fn) => fn());
    anyListeners.forEach((fn) => fn());
  };

  const addTo = (bucket: Set<Listener>, fn: Listener) => { bucket.add(fn); return () => { bucket.delete(fn); }; };

  return {
    all,
    get: (key) => live.get(key),
    keys: () => keyList,
    set,
    setKey,
    update: (change) => set(typeof change === 'function' ? change(all()) : change),
    subscribeKey(key, fn) {
      let bucket = byKey.get(key);
      if (!bucket) { bucket = new Set(); byKey.set(key, bucket); }
      bucket.add(fn);
      return () => {
        const b = byKey.get(key);
        if (!b) return;
        b.delete(fn);
        if (b.size === 0) byKey.delete(key);
      };
    },
    subscribeKeys: (fn) => addTo(keyListeners, fn),
    subscribe: (fn) => addTo(anyListeners, fn),
  };
}
