'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { failureOfResponse } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '@/components/tape/states/LoadFailed';
import type { SignedInRef } from './signedInLive';
import type { TargetRef } from '@/lib/studio/liveTargets';

/**
 * Go live with a saved setup instead of retyping stream keys (the OBS profile
 * idea; docs/APP_STRUCTURE_RESEARCH.md). Lists your setups; picking one loads
 * its destinations into the live panel, named by reference: the keys stay on
 * the server (lib/studio/liveTargets.ts). The panel also makes the setup's
 * scenes the session's (OBS: the scene collection you pick is what you see).
 */

/** A setup destination at go-live: `ref` to stream it by, the ingest host and a masked key hint to show. */
export interface SetupDestinationFull { ref: Extract<TargetRef, { setupId: string }>; platform: string; label: string | null; host: string; keyHint: string; format?: 'landscape' | 'portrait' | 'square'; signedIn?: SignedInRef; delaySec?: number }
/** `mine` false: a teammate's setup, which goes live only from its owner's studio (backend setupController brief). */
export interface SetupSummary { id: string; name: string; isDefault: boolean; mine?: boolean; scenes?: number; destinations: Array<{ platform: string }> }

/**
 * Only the setups this host can use (studio leftovers #4). Linear and GitHub
 * pickers list only what you can act on; a teammate's setup used to be listed
 * and picking it did nothing. The rest are counted for one quiet line.
 */
export function usableSetups(all: SetupSummary[] | null): { usable: SetupSummary[]; hidden: number } | null {
  if (!all) return null;
  const usable = all.filter((s) => s.mine !== false);
  return { usable, hidden: all.length - usable.length };
}

export const HIDDEN_SETUPS_LINE = (n: number) => `${n === 1 ? 'One teammate’s setup is' : `${n} teammates’ setups are`} not listed: a setup goes live from its owner’s studio.`;
/** The setup picked, for the panel: its scenes become the session's (one pick does both, StreamYard's brand pick applies at once). */
export interface PickedSetup { id: string; name: string; scenes: number }

const headers = (): HeadersInit => {
  const token = localStorage.getItem('token');
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
};

/** The host's setups in brief (names, platforms, scene counts), shared by the Go live dialog and the Scenes panel. */
export function useStudioSetups() {
  // A failed load is not "no setups": it says so with Try again (components/tape/states).
  return useApiData<SetupSummary[]>('studio-setups', async () => {
    const r = await fetch(`${API_BASE_URL}/api/setups?brief=1`, { credentials: 'include', headers: headers() });
    if (!r.ok) throw failureOfResponse(r);
    return ((await r.json()) as { setups?: SetupSummary[] }).setups ?? [];
  }, { refreshOnReconnect: false });
}

export function SetupPicker({ disabled, onApply, preferId, active }: { disabled: boolean; onApply: (setup: PickedSetup, d: SetupDestinationFull[], quality?: '720p' | '1080p') => void; preferId?: string; active?: string | null }) {
  const q = useStudioSetups();
  const listed = usableSetups(q.data ?? null);
  const setups = listed?.usable ?? null;
  const [loading, setLoading] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  // A pick that does not load says so; it never fails silently.
  const pick = async (s: SetupSummary) => {
    setLoading(s.id);
    setFailed(null);
    try {
      const r = await fetch(`${API_BASE_URL}/api/setups/${s.id}/use`, { method: 'POST', credentials: 'include', headers: headers() });
      const d = (await r.json()) as { destinations?: SetupDestinationFull[]; quality?: '720p' | '1080p'; message?: string };
      if (r.ok && d.destinations) onApply({ id: s.id, name: s.name, scenes: s.scenes ?? 0 }, d.destinations, d.quality);
      else setFailed(`${s.name} could not be used${d.message ? `: ${d.message}` : '.'}`);
    } catch (e) {
      logger.error('Loading setup failed', e);
      setFailed(`${s.name} could not be loaded. Check your connection and try again.`);
    } finally {
      setLoading(null);
    }
  };

  // Load the show's setup (or the default) once, so Go live is one click.
  const autoPicked = useRef(false);
  useEffect(() => {
    if (!setups || autoPicked.current || active || disabled) return;
    autoPicked.current = true;
    const first = setups.find((s) => s.id === preferId) ?? setups.find((s) => s.isDefault);
    if (first) void pick(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once when the list arrives; pick is stable in effect
  }, [setups]);

  if (setups === null && q.error) return <LoadFailed error={q.error} what="your setups" onRetry={q.retry} compact />;
  if (setups === null) return null;
  return (
    <section className="space-y-2">
      <p className="text-[14px] font-semibold">Setup</p>
      {setups.length === 0 ? (
        <p className="text-[13px] text-[#4A4E55]">Save your destinations once in <Link href="/dashboard/setups" className="font-medium text-black underline">Setups</Link> and they appear here.</p>
      ) : (
        <div role="radiogroup" aria-label="Setup" className="flex flex-wrap gap-2">
          {setups.map((s) => {
            const on = active === s.name;
            return (
              <button key={s.id} type="button" role="radio" aria-checked={on} disabled={disabled || loading !== null} onClick={() => void pick(s)}
                className={`rounded-full border-[1.5px] px-3 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${on ? 'border-black bg-black text-white' : 'border-black/25 bg-white text-black hover:border-black'}`}>
                {s.name} <span className={on ? 'text-white/70' : 'text-[#4A4E55]'}>· {loading === s.id ? '…' : s.destinations.length}</span>
              </button>
            );
          })}
        </div>
      )}
      {failed && <p role="alert" className="text-[13px] text-[#C42A14]">{failed}</p>}
      {listed && listed.hidden > 0 && <p data-testid="setups-hidden" className="text-[12px] text-[#4A4E55]">{HIDDEN_SETUPS_LINE(listed.hidden)}</p>}
    </section>
  );
}
