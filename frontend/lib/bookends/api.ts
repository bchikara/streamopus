import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';

/**
 * A show's intro and outro over REST (backend controllers/bookendController.ts, rules in backend
 * utils/bookendRules.ts): saved on the show, added to whole audio and video exports and podcast
 * episodes unless one asks otherwise, and a short preview on one of the show's takes or exports.
 */

export interface BookendFile { assetId: string; name: string; kind: 'sound' | 'video'; durationSec: number }
export interface ShowBookends { intro: BookendFile | null; outro: BookendFile | null; crossfadeSec: number; duckDb: number }
/** What an export or episode is made with: the show's (default), none, or other files from the library. */
export type BookendChoice = 'show' | 'none' | { mode: 'custom'; intro: string | null; outro: string | null };
export type PreviewSource = { kind: 'export' | 'take'; id: string };

export const CROSSFADE_MAX = 5;
export const DUCK_DEPTHS = [6, 9, 12, 18, 24];

type Reply<T> = { success?: boolean; message?: string } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const enc = encodeURIComponent;

export async function loadBookends(showId: string): Promise<Result<ShowBookends>> {
  const r = (await api.get(`/api/projects/${enc(showId)}/bookends`)) as Reply<{ bookends: ShowBookends }>;
  return r.success && r.bookends ? { ok: true, value: r.bookends } : { ok: false, message: r.message || 'Could not load the intro and outro.' };
}

/** `intro`/`outro`: an asset id, null to clear, absent to keep. */
export async function saveBookends(showId: string, patch: { intro?: string | null; outro?: string | null; crossfadeSec?: number; duckDb?: number }): Promise<Result<ShowBookends>> {
  const r = (await api.put(`/api/projects/${enc(showId)}/bookends`, patch)) as Reply<{ bookends: ShowBookends }>;
  return r.success && r.bookends ? { ok: true, value: r.bookends } : { ok: false, message: r.message || 'Could not save the intro and outro.' };
}

/** The preview as a playable address (revoke it when done). */
export async function previewBookends(showId: string, source: PreviewSource, choice: BookendChoice = 'show'): Promise<Result<string>> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  const res = await fetch(`${API_BASE_URL}/api/projects/${enc(showId)}/bookends/preview`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ source, bookends: choice }),
  }).catch(() => null);
  if (!res) return { ok: false, message: 'Could not reach Cue. Check your connection and try again.' };
  if (!res.ok) {
    const r = (await res.json().catch(() => ({}))) as Reply<unknown>;
    return { ok: false, message: r.message || 'The preview could not be made. Try again.' };
  }
  return { ok: true, value: URL.createObjectURL(await res.blob()) };
}

/** "Intro 0:12" style line for a file. */
export function fileLine(f: BookendFile | null): string {
  if (!f) return 'None';
  const s = Math.round(f.durationSec);
  return `${f.name} (${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}${f.kind === 'video' ? ', video' : ''})`;
}

/** What a choice adds, in words, for the export sheet and the episode dialog. */
export function choiceLine(show: ShowBookends | null, choice: BookendChoice, picture: boolean): string {
  if (choice === 'none') return 'No intro or outro.';
  if (typeof choice === 'object') return 'The files you picked, with the show\'s crossfade and ducking.';
  if (!show || (!show.intro && !show.outro)) return 'This show has no intro or outro yet. Set them in the Library, under the show.';
  const fits = (f: BookendFile | null) => (f && (!picture || f.kind === 'video') ? f : null);
  const intro = fits(show.intro);
  const outro = fits(show.outro);
  if (!intro && !outro) return 'The show\'s intro and outro are sound only, so they go on audio exports and episodes, not videos.';
  return [intro ? `Intro: ${fileLine(intro)}` : '', outro ? `Outro: ${fileLine(outro)}` : ''].filter(Boolean).join(' · ');
}
