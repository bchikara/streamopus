'use client';

import { useEffect, useLayoutEffect, useState } from 'react';

/**
 * The app bar's last known pieces (workspace name, Getting started progress,
 * the person's name and picture), kept on this device so the bar draws at its
 * final size before its data loads (Linear and Slack paint the sidebar from
 * a local cache, then refresh it). Without it the bar first drew without the
 * switcher and the launcher, with a "Y" avatar, then jumped. Read in a layout
 * effect, so the server render and hydration match and the cached value is
 * on screen before the first paint. Storage can be missing (private window,
 * blocked site data): then the bar simply waits for its data, as before.
 */

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
const PREFIX = 'cue:bar:';

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch { return null; }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch { /* not kept on this device */ }
}

/**
 * The last stored value of `key` while `live` is still loading (undefined);
 * once `live` is known it is stored (null clears it) and returned.
 */
export function useBarCache<T>(key: string, live: T | null | undefined): T | null {
  const [cached, setCached] = useState<T | null>(null);
  useIsoLayoutEffect(() => { setCached(read<T>(key)); }, [key]);
  const json = live === undefined ? undefined : JSON.stringify(live);
  useEffect(() => { if (json !== undefined) write(key, live ?? null); }, [key, json]); // eslint-disable-line react-hooks/exhaustive-deps -- json stands for live
  return live === undefined ? cached : live;
}
