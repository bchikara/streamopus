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
  /** Keep a clip: queues the 9:16 render. Resolves once the job is accepted. */
  renderClip: (id: string, cropBias?: number) => Promise<boolean>;
  /** Fetch a short-lived signed URL for a rendered clip. */
  getDownloadUrl: (id: string) => Promise<string | null>;
}

/**
 * How often to re-check clips while a render is in flight.
 *
 * Polling rather than sockets: the backend emits clip-render-* events, but this
 * sheet can be opened from a page with no socket context, and a render that
 * finishes while the user is elsewhere must still resolve. 4s is slow enough to
 * be cheap and fast enough that a short clip doesn't feel stuck.
 */
const RENDER_POLL_MS = 4000;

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

  // While anything is rendering, poll until it settles. Without this the row
  // would sit on "Rendering…" forever even though the file is ready — the
  // no-resolved-state failure the design checklist calls out.
  const hasRendering = clips.some((c) => c.status === 'rendering');
  useEffect(() => {
    if (!hasRendering) return;
    const id = setInterval(() => { void refresh(); }, RENDER_POLL_MS);
    return () => clearInterval(id);
  }, [hasRendering, refresh]);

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

  /**
   * Keep -> render. Flips the row to 'rendering' immediately so the commit is
   * felt at once (Linear's optimistic action), then lets polling carry it to
   * 'ready'. A rejected request reverts, because showing a render that was
   * never queued is worse than showing the Keep button again.
   */
  const renderClip = useCallback(async (id: string, cropBias?: number) => {
    const previous = clips;
    setClips((prev) => prev.map((c) => (c._id === id ? { ...c, status: 'rendering', error: undefined } : c)));

    try {
      const res = await fetch(`${API_BASE_URL}/api/clips/${id}/render`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(cropBias === undefined ? {} : { cropBias }),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      return true;
    } catch (err) {
      logger.error('Could not start clip render', err);
      setClips(previous);
      return false;
    }
  }, [clips]);

  const getDownloadUrl = useCallback(async (id: string) => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/clips/${id}/download`, {
        credentials: 'include',
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const data = await res.json();
      return typeof data?.url === 'string' ? data.url : null;
    } catch (err) {
      logger.error('Could not get clip download link', err);
      return null;
    }
  }, []);

  return { clips, loading, loaded, error, refresh, updateClip, renderClip, getDownloadUrl };
}
