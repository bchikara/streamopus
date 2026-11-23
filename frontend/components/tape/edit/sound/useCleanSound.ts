'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { EditSource } from '@/lib/edit/api';
import type { EditDoc } from '@/lib/edit/doc';
import { cleanOn, readySet, soundTracks, stillWorking, strengthOf, withCleanSound, type CleanStrength, type CleanView } from '@/lib/edit/cleanSound';
import { startClean } from '@/lib/edit/cleanSoundApi';

/**
 * Sound clean-up for the open edit. While it is on, asks the server for a
 * cleaned copy of every voice (made once, in the background) and checks
 * every few seconds until they are all made; the preview switches to each
 * copy as soon as it is ready (`clean`). The state is shared with the Sound
 * panel through a small store, so the workspace asks once and the panel only
 * reads.
 */

const POLL_MS = 3000;

export interface CleanState { on: boolean; strength: CleanStrength; views: CleanView[]; offline: boolean }
const OFF: CleanState = { on: false, strength: 'light', views: [], offline: false };

let current: CleanState = OFF;
const subs = new Set<() => void>();
function publish(next: CleanState): void { current = next; for (const fn of subs) fn(); }
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };

/** What the Sound panel shows. */
export const useCleanState = (): CleanState => useSyncExternalStore(subscribe, () => current, () => OFF);

/** The workspace's side: asks and checks, and gives the preview its sources with the cleaned voices in. */
export function useCleanSound(sources: EditSource[], doc: Pick<EditDoc, 'audio'>): { clean: (s: EditSource) => EditSource } {
  const on = cleanOn(doc);
  const strength = strengthOf(doc);
  const ids = useMemo(() => soundTracks(sources), [sources]);
  const key = ids.join(',');
  const [views, setViews] = useState<CleanView[]>([]);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    setViews([]);
    if (!on || !key) return;
    let alive = true;
    let timer = 0;
    const ask = async () => {
      const got = await startClean(key.split(','), strength);
      if (!alive) return;
      setOffline(got === null);
      if (got) setViews(got);
      if (got === null || stillWorking(got) || got.some((v) => v.status === 'none')) timer = window.setTimeout(() => void ask(), POLL_MS);
    };
    void ask();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [on, key, strength]);

  useEffect(() => { publish({ on, strength, views: on ? views : [], offline: on && offline }); }, [on, strength, views, offline]);
  useEffect(() => () => publish(OFF), []);

  const readyKey = on ? [...readySet(views)].sort().join(',') : '';
  const clean = useCallback(
    (s: EditSource) => (readyKey ? withCleanSound(s, new Set(readyKey.split(',')), strength) : s),
    [readyKey, strength],
  );
  return { clean };
}
