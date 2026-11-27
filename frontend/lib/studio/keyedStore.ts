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
  let map: ReadonlyMap<string, V> = new Map(initial ?? []);
  let keyList: readonly string[] = Array.from(map.keys());
  const byKey = new Map<string, Set<Listener>>();
  const keyListeners = new Set<Listener>();
  const anyListeners = new Set<Listener>();

  const notifyKey = (key: string) => byKey.get(key)?.forEach((fn) => fn());

  const set = (next: ReadonlyMap<string, V>) => {
    if (next === map) return;
    const prev = map;
    const changed: string[] = [];
    for (const [k, v] of next) { if (prev.get(k) !== v || !prev.has(k)) changed.push(k); }
    for (const k of prev.keys()) { if (!next.has(k)) changed.push(k); }
    const keysChanged = !sameKeys(keyList, next);
    if (changed.length === 0 && !keysChanged) return;
    // Own copy, so a caller mutating the Map it passed in cannot change what readers see.
    map = new Map(next);
    if (keysChanged) keyList = Array.from(map.keys());
    changed.forEach(notifyKey);
    if (keysChanged) keyListeners.forEach((fn) => fn());
    anyListeners.forEach((fn) => fn());
  };

  const addTo = (bucket: Set<Listener>, fn: Listener) => { bucket.add(fn); return () => { bucket.delete(fn); }; };

  return {
    all: () => map,
    get: (key) => map.get(key),
    keys: () => keyList,
    set,
    update: (change) => set(typeof change === 'function' ? change(map) : change),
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
