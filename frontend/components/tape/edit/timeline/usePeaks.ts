'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { loadPeaks } from '@/lib/edit/api';
import { PEAK_RATES, type PeakRate } from '@/lib/edit/timeline';

/**
 * Waveforms for the timeline, loaded at the detail the zoom needs. The
 * server may still be drawing one (202): it is asked again a little later,
 * less often each time. Until the wanted detail arrives the lane shows the
 * closest detail already loaded, so zooming never blanks the waveform.
 */

export interface Wave { per: number; peaks: number[]; /** The loudest point, so a quiet mic still shows its shape. */ top: number }
type Entry = Wave | 'loading' | 'failed';

const key = (trackId: string, per: number) => `${trackId}:${per}`;
/** Asked again at most this many times (the edit routes share a request budget with saving). */
const MAX_TRIES = 30;

export function usePeaks(trackIds: string[], per: PeakRate) {
  const cache = useRef(new Map<string, Entry>());
  const [version, setVersion] = useState(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const fetchOne = useCallback((trackId: string, rate: PeakRate, attempt: number) => {
    void loadPeaks(trackId, rate).then((r) => {
      if (!alive.current) return;
      if (r.state === 'later' && attempt < MAX_TRIES) { window.setTimeout(() => { if (alive.current) fetchOne(trackId, rate, attempt + 1); }, r.retryMs || Math.min(8000, 1500 + attempt * 700)); return; }
      const top = r.state === 'ready' ? r.peaks.reduce((m, v) => (v > m ? v : m), 0.01) : 0;
      cache.current.set(key(trackId, rate), r.state === 'ready' ? { per: r.per, peaks: r.peaks, top } : 'failed');
      setVersion((v) => v + 1);
    });
  }, []);

  const wanted = trackIds.join(',');
  useEffect(() => {
    for (const id of wanted ? wanted.split(',') : []) {
      if (cache.current.has(key(id, per))) continue;
      cache.current.set(key(id, per), 'loading');
      fetchOne(id, per, 0);
    }
  }, [wanted, per, fetchOne]);

  /** The best waveform loaded so far for a track: the wanted detail, else the nearest other. */
  const waveOf = useCallback((trackId: string): Wave | null => {
    const order = [...PEAK_RATES].sort((a, b) => Math.abs(a - per) - Math.abs(b - per));
    for (const rate of order) { const e = cache.current.get(key(trackId, rate)); if (e && typeof e === 'object') return e; }
    return null;
  }, [per]);
  const stateOf = useCallback((trackId: string): 'ready' | 'loading' | 'failed' => {
    const e = cache.current.get(key(trackId, per));
    return typeof e === 'object' ? 'ready' : e === 'failed' ? 'failed' : 'loading';
  }, [per]);

  return { waveOf, stateOf, version };
}
