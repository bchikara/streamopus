'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { EditSource } from '@/lib/edit/api';
import type { EditDoc } from '@/lib/edit/doc';
import { readyKey, steadyWanted, withSteady, type FootageView } from '@/lib/edit/footage';
import { startFootage } from '@/lib/edit/footageApi';

/**
 * Steady picture for the open edit (the sound clean-up pattern, sound/useCleanSound.ts). While any
 * camera is set to steady, asks the server for its steadied copy (made once, in the background) and
 * checks every few seconds until they are made; the preview switches to each copy as soon as it is
 * ready (`steady`). Where each copy stands is shared with the picture panel through a small store.
 */

const POLL_MS = 3000;

/** Each camera's steadied copy, by track id. */
export type SteadyViews = ReadonlyMap<string, FootageView>;
const NONE: SteadyViews = new Map();

let current: SteadyViews = NONE;
const subs = new Set<() => void>();
function publish(next: SteadyViews): void { current = next; for (const fn of subs) fn(); }
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };

/** What the picture panel shows. */
export const useSteadyViews = (): SteadyViews => useSyncExternalStore(subscribe, () => current, () => NONE);

export function useSteady(sources: EditSource[], mainId: string, doc: EditDoc): { steady: (s: EditSource) => EditSource } {
  const wanted = useMemo(() => steadyWanted(sources, mainId, doc), [sources, mainId, doc]);
  const key = wanted.map((w) => readyKey(w.trackId, w.kind)).sort().join(',');
  const [views, setViews] = useState<Map<string, FootageView>>(new Map());

  useEffect(() => {
    setViews(new Map());
    if (!key) return;
    let alive = true;
    let timer = 0;
    const pairs = key.split(',').map((k) => k.split(':') as [string, 'steady-light' | 'steady-strong']);
    const ask = async () => {
      const next = new Map<string, FootageView>();
      let again = false;
      for (const kind of ['steady-light', 'steady-strong'] as const) {
        const ids = pairs.filter((p) => p[1] === kind).map((p) => p[0]);
        if (ids.length === 0) continue;
        const got = await startFootage(ids, kind);
        if (!got) { again = true; continue; }
        for (const v of got) next.set(readyKey(v.trackId, kind), v);
        if (got.some((v) => v.status !== 'ready' && v.status !== 'error')) again = true;
      }
      if (!alive) return;
      setViews(next);
      if (again) timer = window.setTimeout(() => void ask(), POLL_MS);
    };
    void ask();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [key]);

  useEffect(() => { publish(views); }, [views]);
  useEffect(() => () => publish(NONE), []);

  const ready = [...views.entries()].filter(([, v]) => v.status === 'ready').map(([k]) => k).sort().join(',');
  const steady = useCallback((s: EditSource) => (ready ? withSteady(s, new Set(ready.split(','))) : s), [ready]);
  return { steady };
}
