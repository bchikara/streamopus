import { api } from '@/lib/api';
import { readSources, type SourcePlatform, type SourceView } from './sourceStatus';

/** Settings > Alert sources over REST (backend /api/alert-sources). Every call answers the fresh list or words to show. */

export type SourcesResult = { ok: true; sources: SourceView[] } | { ok: false; message: string; code?: string };

interface Reply { success?: boolean; message?: string; code?: string; status?: number; sources?: unknown; url?: unknown }

function asResult(r: Reply, fallback: string): SourcesResult {
  if (r.success) return { ok: true, sources: readSources(r.sources) };
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code };
}

export async function loadSources(): Promise<SourcesResult> {
  return asResult((await api.get('/api/alert-sources')) as Reply, 'Could not load alert sources.');
}

/** Twitch: the address to send the browser to. */
export async function connectTwitch(): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const r = (await api.post('/api/alert-sources/twitch/connect')) as Reply;
  if (r.success && typeof r.url === 'string') return { ok: true, url: r.url };
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || 'Could not start connecting Twitch.' };
}

export async function saveSourceToken(platform: SourcePlatform, token: string): Promise<SourcesResult> {
  return asResult((await api.put(`/api/alert-sources/${platform}/token`, { token })) as Reply, 'The token was not saved.');
}

export async function linkYouTubeChannel(): Promise<SourcesResult> {
  return asResult((await api.post('/api/alert-sources/youtube/link', {})) as Reply, 'Could not use your YouTube channel.');
}

export async function setSourceEnabled(platform: SourcePlatform, enabled: boolean): Promise<SourcesResult> {
  return asResult((await api.patch(`/api/alert-sources/${platform}`, { enabled })) as Reply, 'That did not change.');
}

export async function disconnectSource(platform: SourcePlatform): Promise<SourcesResult> {
  return asResult((await api.delete(`/api/alert-sources/${platform}`)) as Reply, 'Could not disconnect.');
}
