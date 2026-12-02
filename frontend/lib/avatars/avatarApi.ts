import { api } from '@/lib/api';
import { parseAvatars, videoOf, type AvatarItem, type AvatarsState, type AvatarVideoItem } from './avatarView';

/** REST calls for AI avatars (backend controllers/aiAvatarController.ts). */

export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };
type Reply = { success?: boolean; message?: string; code?: string; status?: number } & Record<string, unknown>;

function fail(r: Reply, fallback: string): Result<never> {
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, ...(r.code ? { code: r.code } : {}) };
}

export async function getAvatars(): Promise<Result<AvatarsState>> {
  const r = (await api.get('/api/ai-avatars')) as Reply;
  const s = parseAvatars(r);
  return s ? { ok: true, value: s } : fail(r, 'Could not load your avatars.');
}

export async function getAvatarVideos(): Promise<Result<AvatarVideoItem[]>> {
  const r = (await api.get('/api/ai-avatars/videos')) as Reply;
  if (!r.success || !Array.isArray(r.videos)) return fail(r, 'Could not load your avatar videos.');
  return { ok: true, value: r.videos.map(videoOf).filter((v): v is AvatarVideoItem => v !== null) };
}

export interface NewAvatar { name: string; recordingId: string; consent: { agreed: true; version: string; signedName: string } }

export async function makeAvatar(body: NewAvatar): Promise<Result<AvatarItem>> {
  const r = (await api.post('/api/ai-avatars', body)) as Reply;
  const a = r.success && r.avatar ? parseAvatars({ success: true, own: [r.avatar] })?.own[0] : undefined;
  return a ? { ok: true, value: a } : fail(r, 'Could not make the avatar.');
}

export async function deleteAvatar(id: string): Promise<Result<true>> {
  const r = (await api.delete(`/api/ai-avatars/${encodeURIComponent(id)}`)) as Reply;
  return r.success ? { ok: true, value: true } : fail(r, 'Could not delete the avatar.');
}

export interface NewVideo {
  requestKey: string; projectId: string; title?: string; script: string;
  avatar: { kind: 'own' | 'stock'; id: string }; voice: { source: 'provider' | 'cue'; id: string };
}

export async function makeVideo(body: NewVideo): Promise<Result<AvatarVideoItem>> {
  const r = (await api.post('/api/ai-avatars/videos', body)) as Reply;
  const v = r.success ? videoOf(r.video) : null;
  return v ? { ok: true, value: v } : fail(r, 'Could not start the video.');
}
