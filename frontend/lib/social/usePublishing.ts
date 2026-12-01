'use client';

import { useCallback, useEffect, useState } from 'react';
import { getAccounts, getPlatforms, getSchedule, listPosts, type Account, type Category, type MetaLimits, type PlatformInfo, type Platforms, type Post, type Schedule } from './socialApi';

/** Platforms (set up or not, review state, quota, limits) and the workspace's connected accounts. */
export function usePublishing() {
  const [platforms, setPlatforms] = useState<Platforms | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [metaLimits, setMetaLimits] = useState<MetaLimits | null>(null);
  const [available, setAvailable] = useState<PlatformInfo[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    const [p, a] = await Promise.all([getPlatforms(), getAccounts()]);
    if (p.ok) { setPlatforms(p.value.platforms); setCategories(p.value.categories); setMetaLimits(p.value.metaLimits); setAvailable(p.value.available); }
    if (a.ok) setAccounts(a.value);
    setError(!p.ok ? p.message : !a.ok ? a.message : '');
    setLoaded(true);
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  return { platforms, categories, metaLimits, available, accounts, error, loaded, reload };
}

const MOVING = new Set(['scheduled', 'waiting', 'uploading', 'processing']);

/** Posts of the workspace (or of one source, or one time range), refreshed every few seconds while any is on its way. */
export function usePosts(source?: string, range?: { from: string; to: string }) {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [error, setError] = useState('');
  const from = range?.from;
  const to = range?.to;

  const reload = useCallback(async () => {
    const r = await listPosts({ source, from, to });
    if (r.ok) { setPosts(r.value); setError(''); } else setError(r.message);
  }, [source, from, to]);

  useEffect(() => { void reload(); }, [reload]);
  const busy = (posts ?? []).some((p) => MOVING.has(p.status) && (p.status !== 'scheduled' || !p.scheduledAt || new Date(p.scheduledAt).getTime() < Date.now() + 60_000));
  useEffect(() => {
    if (!busy) return undefined;
    const id = window.setInterval(() => { void reload(); }, 4000);
    return () => window.clearInterval(id);
  }, [busy, reload]);
  return { posts, error, reload, setPosts };
}

/** The workspace's queue posting times and the next free one. */
export function useSchedule() {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    const r = await getSchedule();
    if (r.ok) { setSchedule(r.value); setError(''); } else setError(r.message);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { schedule, error, reload, setSchedule };
}
