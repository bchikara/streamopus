'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { asLoadError, LoadError } from './loadError';
import { isReachable, onReachability } from './reachability';

/**
 * One way to load data for a screen: loading, error, Try again, and a quiet
 * refresh when Cue is reachable again. Pages stop hand-rolling this.
 *
 * - A load that takes longer than `timeoutMs` (default 15 s) ends as a
 *   'timeout' error, so nothing spins forever.
 * - Data already shown is kept when a later refresh fails (`error` is set
 *   alongside `data`), so one failed poll never blanks a loaded list.
 * - When the API comes back after being unreachable, a failed or stale load
 *   runs again by itself.
 * - `key` null waits; a new key starts over.
 */

export interface ApiData<T> {
  data: T | undefined;
  error: LoadError | null;
  /** First load in progress (no data yet). */
  loading: boolean;
  /** A load is running (first or refresh). */
  busy: boolean;
  /** Load again; shows loading only when there is no data. */
  retry: () => void;
  /** Replace the data locally (after a save), without a request. */
  setData: (next: T | ((prev: T | undefined) => T)) => void;
}

export interface ApiDataOptions {
  timeoutMs?: number;
  /** Re-load every N ms while the tab is visible. */
  pollMs?: number;
  /** Window events that should re-load (for example a "shows changed" event). */
  events?: string[];
  /**
   * When Cue is reachable again, re-load data already shown (default true).
   * False for editable documents: only a failed first load runs again.
   */
  refreshOnReconnect?: boolean;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new LoadError('timeout')), ms);
    p.then((v) => { window.clearTimeout(t); resolve(v); }, (e: unknown) => { window.clearTimeout(t); reject(e); });
  });
}

export function useApiData<T>(key: string | null, load: () => Promise<T>, opts: ApiDataOptions = {}): ApiData<T> {
  const { timeoutMs = 15_000, pollMs, events, refreshOnReconnect = true } = opts;
  const [data, setDataState] = useState<T | undefined>(undefined);
  const [error, setError] = useState<LoadError | null>(null);
  const [busy, setBusy] = useState(key !== null);
  const loader = useRef(load);
  loader.current = load;
  const seq = useRef(0);
  const hasData = useRef(false);

  const run = useCallback(() => {
    if (key === null) return;
    const mine = ++seq.current;
    setBusy(true);
    withTimeout(loader.current(), timeoutMs).then((value) => {
      if (mine !== seq.current) return;
      hasData.current = true;
      setDataState(value);
      setError(null);
    }, (e: unknown) => {
      if (mine !== seq.current) return;
      setError(asLoadError(e));
    }).finally(() => { if (mine === seq.current) setBusy(false); });
  }, [key, timeoutMs]);

  // New key: start over.
  useEffect(() => {
    hasData.current = false;
    setDataState(undefined);
    setError(null);
    run();
    const counter = seq;
    return () => { counter.current++; };
  }, [run]);

  // Cue reachable again: refresh anything that failed or may be stale.
  const errorRef = useRef(error);
  errorRef.current = error;
  useEffect(() => onReachability((up) => {
    if (!up) return;
    if (hasData.current ? refreshOnReconnect : errorRef.current) run();
  }), [run, refreshOnReconnect]);

  useEffect(() => {
    if (!pollMs) return;
    const id = window.setInterval(() => { if (document.visibilityState === 'visible' && isReachable()) run(); }, pollMs);
    return () => window.clearInterval(id);
  }, [pollMs, run]);

  const eventList = events?.join('|') ?? '';
  useEffect(() => {
    if (!eventList) return;
    const names = eventList.split('|');
    names.forEach((n) => window.addEventListener(n, run));
    return () => names.forEach((n) => window.removeEventListener(n, run));
  }, [eventList, run]);

  const setData = useCallback((next: T | ((prev: T | undefined) => T)) => {
    hasData.current = true;
    setDataState((prev) => (typeof next === 'function' ? (next as (p: T | undefined) => T)(prev) : next));
  }, []);

  return { data, error, loading: data === undefined && busy && !error, busy, retry: run, setData };
}
