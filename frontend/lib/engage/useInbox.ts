'use client';

import { useCallback, useEffect, useState } from 'react';
import { getStatus, listComments, type EngageStatus, type InboxComment } from './engageApi';
import type { InboxFilter } from './inbox';

const POLL_MS = 60_000;

/** The Engager's status (platforms, accounts, quota), loaded once and on demand. */
export function useEngageStatus() {
  const [status, setStatus] = useState<EngageStatus | null>(null);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const reload = useCallback(async () => {
    const r = await getStatus();
    if (r.ok) { setStatus(r.value); setError(null); } else setError({ message: r.message, code: r.code });
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { status, setStatus, error, reload };
}

/** Comments of one inbox group, refreshed every minute while the tab is visible. */
export function useComments(filter: InboxFilter) {
  const [comments, setComments] = useState<InboxComment[] | null>(null);
  const [counts, setCounts] = useState<Record<InboxFilter, number> | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    const r = await listComments(filter);
    if (r.ok) { setComments(r.value.comments); setCounts(r.value.counts); setError(''); } else setError(r.message);
  }, [filter]);
  useEffect(() => { setComments(null); void reload(); }, [reload]);
  useEffect(() => {
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, POLL_MS);
    return () => window.clearInterval(id);
  }, [reload]);
  return { comments, setComments, counts, error, reload };
}
