'use client';

import { useCallback, useEffect, useState } from 'react';
import { getPublisher, listDrafts, type Draft, type Publisher } from './publisherApi';

/** The Publisher's state and its approval list, refreshed every 15 s while the page is open and it is on. */
export function usePublisher() {
  const [publisher, setPublisher] = useState<Publisher | null>(null);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    const [p, d] = await Promise.all([getPublisher(), listDrafts()]);
    if (p.ok) setPublisher(p.value);
    if (d.ok) setDrafts(d.value);
    setError(!p.ok ? p.message : !d.ok ? d.message : '');
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  const on = Boolean(publisher?.enabled);
  useEffect(() => {
    if (!on) return undefined;
    const id = window.setInterval(() => { void reload(); }, 15_000);
    return () => window.clearInterval(id);
  }, [on, reload]);
  return { publisher, setPublisher, drafts, error, reload };
}
