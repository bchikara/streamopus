'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { assetUrl } from '@/lib/stage/assets';
import { readMedia, type MediaDisplay, type MediaPlayback } from '@/lib/stage/playback';
import { clockOffset } from '@/lib/stage/show';
import { useStageState } from '@/lib/studio/stageStore';
import { sendFile } from '@/components/tape/setups/scenes/SourceFields';

/**
 * The studio's side of a clip played into the show: the state from the stage
 * state, the requests that change it (backend controllers/playbackController.ts),
 * and the files that can be played.
 */

export type ClipRequest =
  | { op: 'load'; from: 'asset'; src: string; name: string; durationMs: number; play: boolean }
  | { op: 'load'; from: 'show'; recordingId: string; play: boolean }
  | { op: 'play' } | { op: 'pause' } | { op: 'stop' }
  | { op: 'seek'; ms: number }
  | { op: 'loop'; on: boolean }
  | { op: 'volume'; value: number }
  | { op: 'display'; mode: MediaDisplay }
  | { op: 'duck'; on: boolean };

export interface SceneFile { src: string; name: string; kind: 'video' | 'audio' }
export interface ShowFile { recordingId: string; name: string; kind: 'video' | 'audio'; durationMs: number }

/** One request; the refusal's plain words, or null when it went through. */
export async function sendClip(sessionId: string, req: ClipRequest): Promise<string | null> {
  const res = await api.post<never>(`/api/sessions/${sessionId}/playback`, req);
  if (res.success) return null;
  return res.status === 0 ? 'Cannot reach Cue. Check your connection.' : res.message || 'That did not reach the show.';
}

export async function loadLibrary(sessionId: string): Promise<{ scene: SceneFile[]; show: ShowFile[] } | null> {
  const res = await api.get<never>(`/api/sessions/${sessionId}/playback/library`) as unknown as { success: boolean; scene?: SceneFile[]; show?: ShowFile[] };
  return res.success ? { scene: res.scene ?? [], show: res.show ?? [] } : null;
}

/** A file's length from its metadata, in ms; 0 when the browser cannot tell within a few seconds. */
export function measureDuration(src: string, kind: 'video' | 'audio'): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    const done = (ms: number) => { window.clearTimeout(timer); el.removeAttribute('src'); el.load(); resolve(ms); };
    const timer = window.setTimeout(() => done(0), 8000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : 0);
    el.onerror = () => done(0);
    el.src = assetUrl(src);
  });
}

const MB = 1024 * 1024;

/** Uploads a video or sound with the scene media upload, ready to load. */
export async function uploadClip(file: File): Promise<SceneFile> {
  const kind = file.type.startsWith('audio/') ? 'audio' : 'video';
  if (file.size > 100 * MB) throw new Error('Files can be up to 100 MB. Shorten it or export it at a lower quality.');
  const d = await sendFile('/api/setups/assets', file, kind === 'audio' ? 'sound' : 'video');
  if (typeof d.url !== 'string') throw new Error('Upload failed. Try again.');
  // The stored name says what the server found inside the file, whatever the browser called it.
  return { src: d.url, name: file.name.replace(/\.[^/.]+$/, '') || 'Clip', kind: /\.(mp4|webm)$/.test(d.url) ? 'video' : 'audio' };
}

/** The session's clip and this clock's offset from the server's. */
export function useClip(sessionId: string | null): { media: MediaPlayback | null; offset: number } {
  const state = useStageState();
  const current = state && state.sessionId === sessionId ? state : null;
  const media = useMemo(() => readMedia(current?.show?.media), [current?.show?.media]);
  const serverNow = current?.serverNow;
  const offset = useMemo(() => clockOffset(serverNow, Date.now()), [serverNow]);
  return { media, offset };
}

/** Server time, redrawn a few times a second while `on`, for progress bars. */
export function useServerNow(offset: number, on: boolean): number {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    setNow(Date.now() + offset);
    if (!on) return;
    const id = window.setInterval(() => setNow(Date.now() + offset), 250);
    return () => window.clearInterval(id);
  }, [offset, on]);
  return now;
}
