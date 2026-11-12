'use client';

import { useEffect, useState } from 'react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * A one-off upload speed check for the green room: time sending ~1.5 MB to the
 * server (POST /api/upload/speed-test, which discards it). Runs once, quietly,
 * while the person looks at their preview; never blocks joining.
 */

const BYTES = 1.5 * 1024 * 1024;

function payload(): Blob {
  const buf = new Uint8Array(BYTES);
  for (let i = 0; i < BYTES; i += 65536) crypto.getRandomValues(buf.subarray(i, Math.min(i + 65536, BYTES)));
  return new Blob([buf]);
}

export type UplinkCheck = { state: 'checking' } | { state: 'done'; mbps: number } | { state: 'failed' };

export function useUplinkCheck(enabled: boolean): UplinkCheck {
  const [result, setResult] = useState<UplinkCheck>({ state: 'checking' });
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const run = async () => {
      try {
        const token = localStorage.getItem('token');
        const body = payload();
        const started = performance.now();
        const res = await fetch(`${API_BASE_URL}/api/upload/speed-test`, {
          method: 'POST', credentials: 'include', body,
          headers: { 'Content-Type': 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        });
        const ms = performance.now() - started;
        if (!res.ok) throw new Error(`speed test answered ${res.status}`);
        if (alive) setResult({ state: 'done', mbps: (BYTES * 8) / (ms / 1000) / 1_000_000 });
      } catch (err) {
        logger.warn('[Uplink] speed check failed', { error: String(err) });
        if (alive) setResult({ state: 'failed' });
      }
    };
    void run();
    return () => { alive = false; };
  }, [enabled]);
  return result;
}
