'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { EditSource } from '@/lib/edit/api';
import type { EditDoc } from '@/lib/edit/doc';
import { cleanOn, personCleanAmount, readySet, stillWorking, strengthKey, wantedCopies, withCleanSound, type CleanStrength, type CleanView } from '@/lib/edit/cleanSound';
import { startClean } from '@/lib/edit/cleanSoundApi';

/**
 * Sound clean-up for the open edit. While it is on, asks the server for a
 * cleaned copy of every voice at that person's strength (made once, in the
 * background) and checks every few seconds until they are all made; the
 * preview switches to each copy as soon as it is ready (`clean`). The state
 * is shared with the Sound panel through a small store, so the workspace asks
 * once and the panel only reads.
 */

const POLL_MS = 3000;

export interface CleanState { on: boolean; views: CleanView[]; offline: boolean }
const OFF: CleanState = { on: false, views: [], offline: false };

let current: CleanState = OFF;
const subs = new Set<() => void>();
function publish(next: CleanState): void { current = next; for (const fn of subs) fn(); }
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };

/** What the Sound panel shows. */
export const useCleanState = (): CleanState => useSyncExternalStore(subscribe, () => current, () => OFF);

/** "light:a,b|a60:c": what to ask for, as one string so the effect runs only when it changes. */
function askKey(sources: EditSource[], strengthFor: (personId: string) => CleanStrength): string {
  return [...wantedCopies(sources, strengthFor)].map(([strength, ids]) => `${strength}:${ids.join(',')}`).sort().join('|');
}

/** Asks for every group once; null when the server did not answer. */
async function askAll(key: string): Promise<CleanView[] | null> {
  const out: CleanView[] = [];
  for (const group of key.split('|')) {
    const [strength, ids] = group.split(':') as [CleanStrength, string];
    const got = await startClean(ids.split(','), strength);
    if (got === null) return null;
    out.push(...got.map((v) => ({ ...v, strength })));
  }
  return out;
}

/** The workspace's side: asks and checks, and gives the preview its sources with the cleaned voices in. */
export function useCleanSound(sources: EditSource[], doc: Pick<EditDoc, 'audio' | 'people'>): { clean: (s: EditSource) => EditSource } {
  const on = cleanOn(doc);
  const strengths = useMemo(() => {
    const ids = new Set(sources.flatMap((s) => s.people.map((p) => p.id)));
    return Object.fromEntries([...ids].map((id) => [id, strengthKey(personCleanAmount(doc, id))])) as Record<string, CleanStrength>;
  }, [sources, doc]);
  const strengthsKey = JSON.stringify(strengths);
  // Keyed by the text, so an edit that changes nobody's strength keeps the same function (and the player is not rebuilt).
  const stable = useMemo(() => JSON.parse(strengthsKey) as Record<string, CleanStrength>, [strengthsKey]);
  const strengthFor = useCallback((id: string): CleanStrength => stable[id] ?? 'light', [stable]);
  const key = useMemo(() => askKey(sources, strengthFor), [sources, strengthFor]);
  const [views, setViews] = useState<CleanView[]>([]);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    setViews([]);
    if (!on || !key) return;
    let alive = true;
    let timer = 0;
    const ask = async () => {
      const got = await askAll(key);
      if (!alive) return;
      setOffline(got === null);
      if (got) setViews(got);
      if (got === null || stillWorking(got) || got.some((v) => v.status === 'none')) timer = window.setTimeout(() => void ask(), POLL_MS);
    };
    void ask();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [on, key]);

  useEffect(() => { publish({ on, views: on ? views : [], offline: on && offline }); }, [on, views, offline]);
  useEffect(() => () => publish(OFF), []);

  const readyKey = on ? [...readySet(views)].sort().join(',') : '';
  const clean = useCallback(
    (s: EditSource) => (readyKey ? withCleanSound(s, new Set(readyKey.split(',')), strengthFor) : s),
    [readyKey, strengthFor],
  );
  return { clean };
}
