import { api } from '@/lib/api';
import type { Scene } from '@/lib/stage/scene';

/** Setups over REST (/api/setups). Shapes mirror controllers/setupController.ts. */

export const PLATFORMS = ['youtube', 'twitch', 'facebook', 'linkedin', 'kick', 'tiktok', 'instagram', 'custom'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_NAME: Record<Platform, string> = {
  youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', linkedin: 'LinkedIn', kick: 'Kick', tiktok: 'TikTok', instagram: 'Instagram', custom: 'Custom RTMP',
};

/** Where each platform shows your stream key, so nobody has to search for it. */
export const KEY_HELP: Record<Platform, string> = {
  youtube: 'YouTube Studio → Create → Go live → Stream. Copy the stream key.',
  twitch: 'Twitch Creator Dashboard → Settings → Stream → Primary stream key.',
  facebook: 'Facebook Live Producer → Streaming software → Stream key.',
  linkedin: 'LinkedIn event → Stream with external tool. Copy both the stream URL and key.',
  kick: 'Kick Dashboard → Settings → Stream URL & Key. Copy both.',
  tiktok: 'TikTok LIVE Studio or Live Center → Stream key. Copy both URL and key.',
  instagram: 'Instagram Live Producer gives a URL and key per stream. Copy both.',
  custom: 'Paste the RTMP URL and stream key your service gives you.',
};

/** Platforms whose stream URL never changes; Cue fills it in. */
export const FIXED_URL: Partial<Record<Platform, string>> = {
  youtube: 'rtmp://a.rtmp.youtube.com/live2',
  twitch: 'rtmp://live.twitch.tv/app',
  facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/',
};

export interface SetupDestination { id?: string; platform: Platform; label: string | null; rtmpUrl: string; keyLast4?: string; format?: 'landscape' | 'portrait' | 'square' }
export interface Setup { id: string; name: string; isDefault: boolean; quality: '720p' | '1080p'; lastUsedAt: string | null; destinations: SetupDestination[]; scenes: Scene[]; scenesRev?: number }

export interface DestinationDraft { id?: string; platform: Platform; label: string; rtmpUrl: string; streamKey: string; keyLast4?: string; format: 'landscape' | 'portrait' | 'square' }
/** TikTok and Instagram take vertical video; everyone else starts landscape. */
export const defaultFormat = (p: string): 'landscape' | 'portrait' => (p === 'tiktok' || p === 'instagram' ? 'portrait' : 'landscape');
export interface SetupDraft { id?: string; name: string; quality: '720p' | '1080p'; destinations: DestinationDraft[] }

type Body = { success?: boolean; message?: string; setups?: Setup[]; setup?: Setup };

export async function listSetups(): Promise<Setup[] | null> {
  const r = (await api.get('/api/setups')) as Body;
  return r.setups ?? null;
}

export async function saveSetup(draft: SetupDraft): Promise<{ setup?: Setup; error?: string }> {
  const payload = {
    name: draft.name,
    quality: draft.quality,
    destinations: draft.destinations.map((d) => ({ id: d.id, platform: d.platform, label: d.label, rtmpUrl: d.rtmpUrl, streamKey: d.streamKey || undefined })),
  };
  const r = (draft.id ? await api.put(`/api/setups/${draft.id}`, payload) : await api.post('/api/setups', payload)) as Body;
  return r.setup ? { setup: r.setup } : { error: r.message ?? 'Could not save the setup.' };
}

export const deleteSetup = (id: string) => api.delete(`/api/setups/${id}`);
export const makeDefault = (id: string) => api.post(`/api/setups/${id}/default`, {});

export function toDraft(s: Setup): SetupDraft {
  return {
    id: s.id, name: s.name, quality: s.quality,
    destinations: s.destinations.map((d) => ({ id: d.id, platform: d.platform, label: d.label ?? '', rtmpUrl: d.rtmpUrl, streamKey: '', keyLast4: d.keyLast4, format: d.format ?? defaultFormat(d.platform) })),
  };
}

/** A new setup that starts from scenes (a show type or blank); destinations come later. */
export async function createFromScenes(name: string, scenes?: Scene[]): Promise<{ setup?: Setup; error?: string }> {
  const r = (await api.post('/api/setups', { name, ...(scenes ? { scenes } : {}) })) as Body;
  return r.setup ? { setup: r.setup } : { error: r.message ?? 'Could not create the setup.' };
}
export async function duplicateSetup(id: string): Promise<Setup | null> {
  return ((await api.post(`/api/setups/${id}/duplicate`, {})) as Body).setup ?? null;
}
export async function renameSetup(id: string, name: string): Promise<Setup | null> {
  return ((await api.put(`/api/setups/${id}`, { name })) as Body).setup ?? null;
}
/** Save scenes from outside the editor, with the same stale-save protection (409 returns the newer setup). */
export async function saveScenes(id: string, scenes: Scene[], rev: number): Promise<{ setup?: Setup; conflict?: Setup; error?: string }> {
  const r = (await api.put(`/api/setups/${id}`, { scenes, scenesRev: rev })) as Body & { status?: number };
  if (r.success && r.setup) return { setup: r.setup };
  if (r.status === 409 && r.setup) return { conflict: r.setup };
  return { error: r.message ?? 'Could not save the scenes.' };
}
