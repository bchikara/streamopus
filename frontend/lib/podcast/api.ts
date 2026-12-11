import { API_BASE_URL } from '@/lib/api-config';

/**
 * Podcast hosting over REST (backend controllers/podcast*.ts). Each call
 * answers with the HTTP status so the screen can say what happened; status 0
 * means no answer at all (offline, server restarting).
 */

export interface Missing { field: string; message: string }

export interface Podcast {
  id: string; title: string; author: string; description: string; category: string; subcategory?: string; language: string;
  explicit: boolean; ownerName?: string; ownerEmail?: string; type: 'episodic' | 'serial'; website?: string; locked: boolean;
  feedUrl: string; coverUrl?: string; missing: Missing[];
}

export interface PodcastListItem { id: string; title: string; author: string; feedUrl: string; coverUrl?: string; episodes: number; downloads: number }

export type EpisodeStatus = 'draft' | 'scheduled' | 'published';

export interface Episode {
  id: string; guid: string; title: string; notes: string; season?: number; episode?: number; explicit?: boolean;
  /** Names of the intro and outro added to its sound. */
  bookends?: { intro?: string; outro?: string };
  status: EpisodeStatus; live: boolean; publishAt?: string; source: { kind: 'export' | 'take'; id: string };
  media: { state: 'preparing' | 'ready' | 'error'; sizeBytes?: number; durationSec?: number; error?: string };
  chapters: number; transcript: boolean; downloads: number; enclosureUrl?: string;
}

export interface PodcastPageData { podcast: Podcast; episodes: Episode[]; stats: { total: number; days: Array<{ day: string; count: number }> } }

/** `showId`: whose intro and outro apply; `bookends`: an export that already has them. */
export interface SourceOption { kind: 'export' | 'take'; id: string; name: string; detail: string; durationSec?: number; at: string; showId?: string; bookends?: boolean }

export interface PodcastMeta { categories: Record<string, string[]>; languages: string[] }

export type Answer<T> = { ok: true; status: number; body: T } | { ok: false; status: number; message: string };

const NO_ANSWER = 'No connection to Cue. Check your internet and try again.';

export async function call<T>(method: string, path: string, body?: unknown): Promise<Answer<T>> {
  try {
    const form = body instanceof FormData;
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method, credentials: 'include',
      ...(form ? { body } : body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
    });
    const json = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
    if (res.ok && json) return { ok: true, status: res.status, body: json };
    return { ok: false, status: res.status, message: json?.message || (res.status === 404 ? 'This podcast does not exist any more.' : 'Something went wrong. Try again.') };
  } catch {
    return { ok: false, status: 0, message: NO_ANSWER };
  }
}

export const podcastApi = {
  meta: () => call<PodcastMeta>('GET', '/api/podcasts/meta'),
  list: () => call<{ podcasts: PodcastListItem[] }>('GET', '/api/podcasts'),
  create: (fields: Partial<Podcast>) => call<{ podcast: Podcast }>('POST', '/api/podcasts', fields),
  get: (id: string) => call<PodcastPageData>('GET', `/api/podcasts/${encodeURIComponent(id)}`),
  update: (id: string, fields: Partial<Podcast>) => call<{ podcast: Podcast }>('PATCH', `/api/podcasts/${encodeURIComponent(id)}`, fields),
  remove: (id: string) => call<{ success: boolean }>('DELETE', `/api/podcasts/${encodeURIComponent(id)}`),
  cover: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return call<{ podcast: Podcast; recommended: boolean; size: number }>('PUT', `/api/podcasts/${encodeURIComponent(id)}/cover`, form);
  },
  sources: (id: string) => call<{ sources: SourceOption[] }>('GET', `/api/podcasts/${encodeURIComponent(id)}/sources`),
  createEpisode: (id: string, body: EpisodeBody & { source: { kind: 'export' | 'take'; id: string }; bookends?: unknown }) =>
    call<{ episode: Episode }>('POST', `/api/podcasts/${encodeURIComponent(id)}/episodes`, body),
  updateEpisode: (id: string, episodeId: string, body: Partial<EpisodeBody>) =>
    call<{ episode: Episode }>('PATCH', `/api/podcasts/${encodeURIComponent(id)}/episodes/${encodeURIComponent(episodeId)}`, body),
  retryEpisode: (id: string, episodeId: string) => call<{ success: boolean }>('POST', `/api/podcasts/${encodeURIComponent(id)}/episodes/${encodeURIComponent(episodeId)}/retry`),
  removeEpisode: (id: string, episodeId: string) => call<{ success: boolean }>('DELETE', `/api/podcasts/${encodeURIComponent(id)}/episodes/${encodeURIComponent(episodeId)}`),
};

export interface EpisodeBody {
  title: string; notes: string; season: number | null; episode: number | null; explicit: boolean | null;
  publish: 'now' | 'schedule' | 'draft'; publishAt?: string;
}

/** 1:02:03 or 12:03. */
export function clock(sec: number | undefined): string {
  if (!sec || sec < 0) return '';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** 24.6 MB. */
export function megabytes(bytes: number | undefined): string {
  return bytes ? `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB` : '';
}
