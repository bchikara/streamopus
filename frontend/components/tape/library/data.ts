'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';

/** Library data over REST (/api/library). Shapes mirror controllers/libraryController.ts. */

/** `audioOnly`: the take has sound and no picture (recorded in audio-only mode, or nobody had a camera on). */
export interface LibraryTake { id: string; name: string; duration: number; status: string; thumbnail: boolean; audioOnly?: boolean; createdAt: string }
export interface LibraryItem {
  key: string; sessionId: string | null; name: string; showId: string; showName: string; at: string; durationSec: number;
  takes: LibraryTake[]; people: string[]; tracks: number; tracksReady: number; tracksFailed: number; clipsWaiting: number;
}
export interface LibraryShow { id: string; name: string; sessions: number }

/** `format` is the file's type (audio/webm, audio/wav, video/mp4); `peaks` its waveform, 0..1, once drawn. */
export interface FileTrack { id: string; type: string; source: string; status: string; person: string; duration: number; size: number; format: string; peaks?: number[] }
export interface SessionTake extends LibraryTake { tracks: FileTrack[] }
/** `marked`: the moment holds a point the host marked while recording (K in the studio). */
export interface Moment { id: string; takeId: string; title: string; startSec: number; endSec: number; score: number | null; status: string; marked?: boolean; /** A made clip cut before the last change to its start, end or crop. */ outOfDate?: boolean }
export interface SessionDetail { key: string; name: string; showId: string; showName: string; at: string; takes: SessionTake[]; clips: Moment[] }

export const frameUrl = (takeId: string) => `${API_BASE_URL}/api/stream/thumbnail/${takeId}`;
export const trackUrl = (trackId: string) => `${API_BASE_URL}/api/stream/track/${trackId}`;
/** The same file as a download, saved under `name` (the server adds the extension). */
export const downloadUrl = (trackId: string, name: string) => `${trackUrl(trackId)}?download=${encodeURIComponent(name)}`;

/** `enabled` false waits (the global search loads it only once opened). */
export function useLibrary(enabled = true) {
  const [data, setData] = useState<{ items: LibraryItem[]; shows: LibraryShow[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!enabled || (data && round === 0)) return;
    void api.get('/api/library').then((r) => {
      const body = r as { success?: boolean; items?: LibraryItem[]; shows?: LibraryShow[] };
      if (body.items && body.shows) setData({ items: body.items, shows: body.shows });
      else setFailed(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `data` only gates the first load; `round` asks again
  }, [enabled, round]);
  return { data, failed, reload: () => setRound((n) => n + 1) };
}

export function useSessionDetail(key: string) {
  const [item, setItem] = useState<SessionDetail | null>(null);
  const [status, setStatus] = useState<'loading' | 'ok' | 'missing' | 'failed'>('loading');
  const load = useCallback(() => {
    void api.get(`/api/library/${key}`).then((r) => {
      const body = r as { success?: boolean; item?: SessionDetail; message?: string };
      if (body.item) { setItem(body.item); setStatus('ok'); } else setStatus(body.message?.includes('Not found') ? 'missing' : 'failed');
    });
  }, [key]);
  useEffect(load, [load]);
  // Right after a take or upload the server is still processing it (length, tracks):
  // look again every few seconds until everything is ready, so "Still saving" clears itself.
  const busy = Boolean(item?.takes.some((t) => !t.duration || t.tracks.some((tr) => tr.status === 'processing')));
  useEffect(() => {
    if (!busy) return;
    const id = window.setInterval(load, 4000);
    return () => window.clearInterval(id);
  }, [busy, load]);
  return { item, status, setItem };
}

export function length(sec: number): string {
  const s = Math.round(sec);
  if (s < 60) return `${s} sec`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function when(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
