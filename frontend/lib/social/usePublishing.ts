'use client';

import { useCallback, useEffect, useState } from 'react';
import { getAccounts, getPlatforms, listPosts, type Account, type Category, type MetaLimits, type Platforms, type Post } from './socialApi';

/** Platforms (set up or not, review state, quota) and the workspace's connected accounts. */
export function usePublishing() {
  const [platforms, setPlatforms] = useState<Platforms | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [metaLimits, setMetaLimits] = useState<MetaLimits | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    const [p, a] = await Promise.all([getPlatforms(), getAccounts()]);
    if (p.ok) { setPlatforms(p.value.platforms); setCategories(p.value.categories); setMetaLimits(p.value.metaLimits); }
    if (a.ok) setAccounts(a.value);
    setError(!p.ok ? p.message : !a.ok ? a.message : '');
    setLoaded(true);
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  return { platforms, categories, metaLimits, accounts, error, loaded, reload };
}

const MOVING = new Set(['scheduled', 'waiting', 'uploading', 'processing']);

/** Posts of the workspace (or of one source), refreshed every few seconds while any is on its way. */
export function usePosts(source?: string) {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    const r = await listPosts(source ? { source } : {});
    if (r.ok) { setPosts(r.value); setError(''); } else setError(r.message);
  }, [source]);

  useEffect(() => { void reload(); }, [reload]);
  const busy = (posts ?? []).some((p) => MOVING.has(p.status) && (p.status !== 'scheduled' || !p.scheduledAt || new Date(p.scheduledAt).getTime() < Date.now() + 60_000));
  useEffect(() => {
    if (!busy) return undefined;
    const id = window.setInterval(() => { void reload(); }, 4000);
    return () => window.clearInterval(id);
  }, [busy, reload]);
  return { posts, error, reload, setPosts };
}
