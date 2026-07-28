'use client';

import { useCallback, useEffect, useState } from 'react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import type { Clip } from '@/types/clip';

/**
 * Real clips from GET /api/clips — replaces the mock clip data the Grow page
 * used to render (invented "virality 94" scores against a hardcoded episode).
 *
 * Returns an explicit `loaded` flag rather than inferring emptiness from
 * `clips.length === 0`: "no clips yet" and "haven't asked yet" are different
 * states, and conflating them is how a surface ends up asserting something it
 * doesn't know.
 */

const getAuthHeaders = (): Record<string, string> => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};

interface UseClipsResult {
  clips: Clip[];
  loading: boolean;
  /** True once a fetch has completed (success or failure). */
  loaded: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Rename, or keep vs. discard. Optimistic, reverted on failure. */
  updateClip: (id: string, patch: { title?: string; status?: 'suggested' | 'discarded' }) => Promise<boolean>;
}

export function useClips(recordingId?: string, limit = 50): UseClipsResult {
  const [clips, setClips] = useState<Clip[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: String(limit) });
      if (recordingId) params.set('recordingId', recordingId);

      const res = await fetch(`${API_BASE_URL}/api/clips?${params.toString()}`, {
        credentials: 'include',
        headers: getAuthHeaders(),
      });

      if (!res.ok) {
        // 401 is not an error worth surfacing — the caller is signed out and the
        // page's auth gate handles it.
        if (res.status === 401) {
          setClips([]);
          return;
        }
        throw new Error(`Request failed (${res.status})`);
      }

      const data = await res.json();
      setClips(Array.isArray(data?.clips) ? data.clips : []);
    } catch (err) {
      logger.error('Could not load clips', err);
      setError('Could not load clips');
      setClips([]);
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, [recordingId, limit]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const updateClip = useCallback(
    async (id: string, patch: { title?: string; status?: 'suggested' | 'discarded' }) => {
      const previous = clips;
      // Optimistic: discarding removes it from the list immediately, since the
      // list excludes discarded clips server-side too.
      setClips((prev) =>
        patch.status === 'discarded'
          ? prev.filter((c) => c._id !== id)
          : prev.map((c) => (c._id === id ? { ...c, ...patch } : c)),
      );

      try {
        const res = await fetch(`${API_BASE_URL}/api/clips/${id}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify(patch),
        });
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        return true;
      } catch (err) {
        logger.error('Could not update clip', err);
        setClips(previous);
        return false;
      }
    },
    [clips],
  );

  return { clips, loading, loaded, error, refresh, updateClip };
}
