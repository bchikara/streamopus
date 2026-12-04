'use client';

import { useEffect, useState } from 'react';
import { listImported, type ImportedPack } from './imported';
import { registerBuilt } from './built';

/**
 * The workspace's own packs (imported and made in the builder), loaded once
 * per page and shared: the built ones are registered so `packById` finds
 * them (lib/packs/built.ts). A save in the builder calls `reloadWorkspacePacks`,
 * and every screen using the hook re-reads.
 */

let last: ImportedPack[] = [];
let loading: Promise<ImportedPack[]> | null = null;
const listeners = new Set<() => void>();

export function reloadWorkspacePacks(): Promise<ImportedPack[]> {
  loading = listImported().then((r) => {
    last = r.packs;
    registerBuilt(r.packs);
    listeners.forEach((f) => f());
    return r.packs;
  });
  return loading;
}

/** Fills the registry with a list the caller already has (the gallery's own load). */
export function setWorkspacePacks(packs: ImportedPack[]): void {
  last = packs;
  loading = Promise.resolve(packs);
  registerBuilt(packs);
  listeners.forEach((f) => f());
}

/** `tick` changes whenever the list is loaded again, so memos over `packById` recompute. */
export function useWorkspacePacks(): { packs: ImportedPack[]; tick: number } {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((n) => n + 1);
    listeners.add(on);
    void (loading ?? reloadWorkspacePacks()).then(on);
    return () => { listeners.delete(on); };
  }, []);
  return { packs: last, tick };
}
