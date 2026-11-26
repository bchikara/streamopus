'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { onReachability } from '@/lib/net/reachability';
import { listSounds, loadSoundPeaks, uploadSound, type LibrarySound } from '@/lib/edit/soundsApi';

/**
 * The person's uploaded sounds, shared by the Sound panel and the timeline
 * (which needs each file's length for trimming and its waveform). Loaded once
 * per visit; an upload joins the list as soon as the server has checked it.
 */

export interface Uploading { id: number; name: string; progress: number }
let uploads = 0;
interface State { sounds: LibrarySound[]; status: 'idle' | 'loading' | 'ready' | 'failed'; uploading: Uploading[]; peaks: Record<string, { per: number; peaks: number[] } | 'loading' | 'failed'> }

let state: State = { sounds: [], status: 'idle', uploading: [], peaks: {} };
const subs = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; for (const fn of subs) fn(); };
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const read = () => state;

export function refreshLibrary(): void {
  if (state.status === 'loading') return;
  set({ status: 'loading' });
  void listSounds().then((sounds) => set(sounds ? { sounds, status: 'ready' } : { status: 'failed' }));
}

/** The library, loaded on first use. */
export function useLibrary(): State {
  const s = useSyncExternalStore(subscribe, read, read);
  useEffect(() => { if (state.status === 'idle') refreshLibrary(); }, []);
  // Cue reachable again: a failed load runs again by itself.
  useEffect(() => onReachability((up) => { if (up && state.status === 'failed') refreshLibrary(); }), []);
  return s;
}

export const soundBySrc = (src: string): LibrarySound | undefined => state.sounds.find((x) => x.src === src);

/** Asks for a sound's waveform once (by its stored address). */
export function wantPeaks(src: string): void {
  const s = soundBySrc(src);
  if (!s || state.peaks[src]) return;
  set({ peaks: { ...state.peaks, [src]: 'loading' } });
  void loadSoundPeaks(s.id).then((p) => set({ peaks: { ...state.peaks, [src]: p ?? 'failed' } }));
}

/** Uploads files one after another; each answers with the new sound or why it was refused. */
export async function uploadFiles(files: File[], onDone: (sound: LibrarySound | null, message?: string) => void): Promise<void> {
  for (const file of files) {
    const name = file.name.replace(/\.[a-z0-9]{2,4}$/i, '').slice(0, 120) || 'Sound';
    const entry: Uploading = { id: ++uploads, name, progress: 0 };
    set({ uploading: [...state.uploading, entry] });
    const r = await uploadSound(file, name, (p) => set({ uploading: state.uploading.map((u) => (u.id === entry.id ? { ...u, progress: p } : u)) }));
    const added = r.sound;
    set({ uploading: state.uploading.filter((u) => u.id !== entry.id), ...(added ? { sounds: [added, ...state.sounds.filter((s) => s.id !== added.id)] } : {}) });
    onDone(r.sound ?? null, r.message);
  }
}

export function forgetSound(id: string): void { set({ sounds: state.sounds.filter((s) => s.id !== id) }); }
export function replaceSound(next: LibrarySound): void { set({ sounds: state.sounds.map((s) => (s.id === next.id ? next : s)) }); }

/** A sound taken from the asset library (it may already be in the list). */
export function addSound(next: LibrarySound): void { set({ sounds: [next, ...state.sounds.filter((s) => s.id !== next.id)] }); }
