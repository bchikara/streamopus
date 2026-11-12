'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * Go live with a saved setup instead of retyping stream keys (the OBS profile
 * idea; docs/APP_STRUCTURE_RESEARCH.md). Lists your setups; picking one loads
 * its destinations, real keys included, into the live panel.
 */

export interface SetupDestinationFull { platform: string; label: string | null; url: string; streamKey: string; format?: 'landscape' | 'portrait' | 'square' }
interface SetupSummary { id: string; name: string; isDefault: boolean; destinations: Array<{ platform: string }> }

const headers = (): HeadersInit => {
  const token = localStorage.getItem('token');
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
};

export function SetupPicker({ disabled, onApply }: { disabled: boolean; onApply: (name: string, d: SetupDestinationFull[]) => void }) {
  const [setups, setSetups] = useState<SetupSummary[] | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  useEffect(() => {
    fetch(`${API_BASE_URL}/api/setups`, { credentials: 'include', headers: headers() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { setups?: SetupSummary[] } | null) => setSetups(d?.setups ?? []))
      .catch(() => setSetups([]));
  }, []);

  const pick = async (s: SetupSummary) => {
    setLoading(s.id);
    try {
      const r = await fetch(`${API_BASE_URL}/api/setups/${s.id}/use`, { method: 'POST', credentials: 'include', headers: headers() });
      const d = (await r.json()) as { destinations?: SetupDestinationFull[] };
      if (d.destinations) onApply(s.name, d.destinations);
    } catch (e) {
      logger.error('Loading setup failed', e);
    } finally {
      setLoading(null);
    }
  };

  if (setups === null) return null;
  return (
    <div>
      <p className="mb-2 text-xs font-semibold text-cue-muted">Go live with a setup</p>
      {setups.length === 0 ? (
        <p className="text-sm text-cue-muted">Save your destinations once in <Link href="/dashboard/setups" className="text-cue-lime underline">Setups</Link> and they appear here.</p>
      ) : (
        <ul className="space-y-1.5">
          {setups.map((s) => (
            <li key={s.id}>
              <button type="button" disabled={disabled || loading !== null} onClick={() => void pick(s)} className="flex w-full items-center justify-between rounded-cue border border-white/[0.08] bg-white/[0.04] px-3 py-2.5 text-left text-sm text-cue-text transition-colors hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 disabled:opacity-50">
                <span className="truncate font-medium">{s.name}{s.isDefault && <span className="ml-2 rounded-full bg-cue-lime px-1.5 py-0.5 text-[10px] font-semibold text-cue-bg">Default</span>}</span>
                <span className="text-xs text-cue-muted">{loading === s.id ? 'Loading…' : `${s.destinations.length} destination${s.destinations.length === 1 ? '' : 's'}`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
