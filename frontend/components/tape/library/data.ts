'use client';

import { useCallback, useEffect, useState } from 'react';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { API_BASE_URL } from '@/lib/api-config';
import type { ClipDirection } from '@/lib/clips/directView';
import type { TakeSafety, TakeUpload } from '@/lib/recording/takeUploadView';

/** Library data over REST (/api/library). Shapes mirror controllers/libraryController.ts. */

/**
 * An added file on its way to the editor (backend services/media/prepare.ts). Absent on studio takes.
 * `editable` turns true as soon as the editor can play it; `transcript` is the automatic transcript's state.
 */
export interface TakePrep { state: 'preparing' | 'ready' | 'error'; editable: boolean; step?: string; /** Files imported together: the sync's state (backend services/multitrack/). */ multitrack?: 'uploading' | 'syncing' | 'ready' | 'error'; progress?: number; error?: string; transcript?: 'waiting' | 'started' | 'refused' | 'skipped' | 'failed'; transcriptNote?: string }
/** `audioOnly`: the take has sound and no picture (recorded in audio-only mode, or nobody had a camera on). */
/** Someone whose part of the take came (wholly or in stretches) from the server's backup copy. */
export interface BackupUsed { person: string; whole: boolean; stretches: Array<{ fromSec: number; toSec: number }> }
/** Read from an added file by the server (backend services/media/importTags.ts). */
export interface ImportTags { fileDate?: string; type: 'video' | 'audio'; duration: number; resolution?: string; quality?: string; orientation?: 'landscape' | 'portrait' | 'square'; origin: 'upload' | 'phone' | 'link' | 'drive' | 'dropbox' | 'avatar' }
/** `upload`: where a take still processing really stands (backend services/takeUploadState.ts); absent once it is ready. */
export interface LibraryTake { id: string; name: string; duration: number; status: string; thumbnail: boolean; poster?: string | null; audioOnly?: boolean; /** "ready" once its transcript is written. */ transcript?: 'ready'; createdAt: string; prep?: TakePrep; backupUsed?: BackupUsed[]; tags?: ImportTags; upload?: TakeUpload; safety?: TakeSafety }
/** Whether the editor can open this take: it has a length, and an added file has been read and can play. */
export const canEdit = (t: LibraryTake): boolean => t.duration > 0 && (!t.prep || t.prep.editable);
export interface LibraryItem {
  key: string; sessionId: string | null; name: string; showId: string; showName: string; at: string; durationSec: number;
  takes: LibraryTake[]; people: string[]; tracks: number; tracksReady: number; tracksFailed: number; clipsWaiting: number;
  /** A session with only a whiteboard and no takes: its pages drawn (backend services/libraryBoards.ts). */
  board?: number;
}
export interface LibraryShow { id: string; name: string; sessions: number }

/** `format` is the file's type (audio/webm, audio/wav, video/mp4); `peaks` its waveform, 0..1, once drawn; `preview` a lighter copy for playing exists. */
export interface FileTrack { id: string; type: string; source: string; status: string; person: string; duration: number; size: number; format: string; peaks?: number[]; preview?: boolean; width?: number; height?: number }
export interface SessionTake extends LibraryTake { tracks: FileTrack[] }
/** `marked`: the moment holds a point the host marked while recording (K in the studio). */
export interface Moment { id: string; takeId: string; title: string; startSec: number; endSec: number; score: number | null; status: string; marked?: boolean; /** Why Cue picked it, strongest first ("laughter", "loud moment"); absent on older ones. */ reasons?: string[]; /** A made clip cut before the last change to its start, end, crop or formats. */ outOfDate?: boolean; /** Shapes it can be downloaded in (clip formats). */ files?: string[]; /** A waveform audiogram rather than a cut of the picture. */ kind?: 'audiogram'; /** Found by Find clips or made from a transcript selection: why, with the matched lines (lib/clips/directView.ts). */ direction?: ClipDirection }
export interface SessionDetail { key: string; name: string; showId: string; showName: string; at: string; takes: SessionTake[]; clips: Moment[]; /** Whiteboard pages of a session with no takes. */ board?: number }

/** A poster frame by its random public path from the API (backend services/posterUrl.ts). */
export const frameUrl = (poster: string) => `${API_BASE_URL}${poster}`;
/** For playing: the browser copy of an added file when it has one (an HEVC phone video, an AVI, a FLAC), else the file itself. */
export const trackUrl = (trackId: string) => `${API_BASE_URL}/api/stream/track/${trackId}?v=preview`;
/** The original file as a download, saved under `name` (the server adds the extension). */
export const downloadUrl = (trackId: string, name: string) => `${API_BASE_URL}/api/stream/track/${trackId}?download=${encodeURIComponent(name)}`;

type LibraryData = { items: LibraryItem[]; shows: LibraryShow[] };
const pickLibrary = (b: Record<string, unknown>): LibraryData | undefined =>
  (Array.isArray(b.items) && Array.isArray(b.shows) ? { items: b.items as LibraryItem[], shows: b.shows as LibraryShow[] } : undefined);

/**
 * `enabled` false waits (the global search loads it only once opened). Loading,
 * failure, Try again and refresh-on-reconnect come from lib/net/useApiData;
 * `failed` is true only when nothing could be shown.
 */
export function useLibrary(enabled = true) {
  // Once asked for, keep the list (closing the search does not drop it).
  const [on, setOn] = useState(enabled);
  useEffect(() => { if (enabled) setOn(true); }, [enabled]);
  const q = useApiData<LibraryData>(on ? 'library' : null, () => getData('/api/library', pickLibrary));
  const reload = q.retry;
  // Added files still being prepared for editing: look again until they are ready, so "Preparing" clears itself.
  const preparing = Boolean(q.data?.items.some((i) => i.takes.some((t) => t.prep?.state === 'preparing')));
  useEffect(() => {
    if (!preparing) return;
    const id = window.setInterval(reload, 5000);
    return () => window.clearInterval(id);
  }, [preparing, reload]);
  return { data: q.data ?? null, failed: Boolean(q.error && !q.data), reload, q };
}

export function useSessionDetail(key: string) {
  const q = useApiData<SessionDetail>(`library:${key}`, () => getData(`/api/library/${key}`, (b) => b.item as SessionDetail | undefined));
  const item = q.data ?? null;
  const status: 'loading' | 'ok' | 'missing' | 'failed' = item ? 'ok' : q.error?.kind === 'missing' ? 'missing' : q.error ? 'failed' : 'loading';
  const load = q.retry;
  // Right after a take or upload the server is still processing it (length, tracks):
  // look again every few seconds until everything is ready, so "Still saving" clears itself.
  // A paused or unfinished upload is not looked at again every few seconds: nothing arrives until its device is back.
  const busy = Boolean(item?.takes.some((t) => (t.upload ? t.upload.state === 'uploading' : !t.duration || t.prep?.state === 'preparing' || t.tracks.some((tr) => tr.status === 'processing'))));
  useEffect(() => {
    if (!busy) return;
    const id = window.setInterval(load, 4000);
    return () => window.clearInterval(id);
  }, [busy, load]);
  const setData = q.setData;
  const setItem = useCallback((fn: (cur: SessionDetail | null) => SessionDetail | null) => {
    setData((cur) => fn(cur ?? null) ?? (cur as SessionDetail));
  }, [setData]);
  return { item, status, setItem, q };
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
