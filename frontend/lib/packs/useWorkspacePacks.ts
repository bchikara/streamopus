'use client';

import { useEffect, useState } from 'react';
import { listImported, type ImportedPack } from './imported';
import { registerBuilt, registerSessionPacks } from './built';
import { api } from '@/lib/api';
import type { Scene } from '@/lib/stage/scene';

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

/** What the on-air look names (pack tags and theme layer keys), so the Show panel re-reads its packs when it changes. */
export function lookKey(scenes: Scene[]): string {
  const tags = scenes.map((s) => (s.pack ? `${s.pack.id}@${s.pack.version}` : '')).filter(Boolean);
  const keys = scenes.flatMap((s) => s.layers.filter((l) => l.type === 'theme').map((l) => String(l.props.key)));
  return Array.from(new Set([...tags, ...keys])).sort().join(',');
}

/**
 * The Show panel's packs: those of the workspace the session's setup lives in
 * (backend GET /api/sessions/:id/packs), so a producer from another account
 * gets the host's presets and pack chips. Loaded again when the on-air look
 * names a pack or version not yet known (a pack switch, a new version).
 * `tick` changes on every load.
 */
export function useSessionPacks(sessionId: string | undefined, want: string): { packs: ImportedPack[]; tick: number } {
  const [state, setState] = useState<{ packs: ImportedPack[]; tick: number }>({ packs: [], tick: 0 });
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    void api.get<{ packs: ImportedPack[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/packs`).then((r) => {
      const packs = (r as unknown as { packs?: ImportedPack[] }).packs;
      if (!live || !r.success || !Array.isArray(packs)) return;
      registerSessionPacks(packs);
      setState((s) => ({ packs, tick: s.tick + 1 }));
    });
    return () => { live = false; };
  }, [sessionId, want]);
  return state;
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
