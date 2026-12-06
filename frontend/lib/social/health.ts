'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { AccountHealth } from './healthWords';

/** Every publishing account's health (backend GET /api/social/health): ok, needs a reconnect, or sign-in ending soon, with its post counts. */

const STATES = new Set(['ok', 'reconnect', 'expiring']);
const isHealth = (v: unknown): v is AccountHealth => {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.platform === 'string' && STATES.has(String(o.state));
};

export async function getHealth(): Promise<AccountHealth[] | null> {
  const r = (await api.get('/api/social/health')) as { success?: boolean; accounts?: unknown };
  if (!r.success || !Array.isArray(r.accounts)) return null;
  return r.accounts.filter(isHealth).map((a) => ({ ...a, pending: Number(a.pending) || 0, held: Number(a.held) || 0, failed: Number(a.failed) || 0 }));
}

/** Health of the workspace's accounts; `null` until loaded (and kept null when the server has none: nothing is shown then). */
export function useHealth() {
  const [accounts, setAccounts] = useState<AccountHealth[] | null>(null);
  const reload = useCallback(async () => {
    const r = await getHealth();
    if (r) setAccounts(r);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { accounts, reload };
}
