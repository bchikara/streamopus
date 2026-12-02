/**
 * AI avatars (backend /api/ai-avatars, services/aiAvatar/): the answers read
 * safely, and the words the Library > Avatar tab shows. Pure, so the check
 * can pin them (lib/avatars/__checks__/avatar-view.check.mjs).
 */

export type AvatarStatus = 'training' | 'ready' | 'failed';
export type VideoStatus = 'queued' | 'rendering' | 'ready' | 'failed';

export interface AvatarItem {
  id: string; kind: 'own' | 'stock'; name: string; status: AvatarStatus; previewImageUrl?: string; error?: string;
  consent?: { signedName: string; agreedAt: string; version: string };
}
export interface AvatarVideoItem {
  id: string; title: string; status: VideoStatus; progress: number; avatar: { kind: 'own' | 'stock'; name: string };
  voice: 'avatar' | 'cue'; minutes: number; recordingId?: string; projectId: string; durationSec?: number; error?: string; createdAt: string;
}
export interface AvatarPlan { name: string; minutes: number; used: number; enforced: boolean }
export interface AvatarsState {
  available: boolean; provider: string | null; consent: { version: string; text: string } | null;
  own: AvatarItem[]; stock: AvatarItem[]; ownVoices: boolean; plan: AvatarPlan | null;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function avatarOf(v: unknown): AvatarItem | null {
  if (!isRec(v)) return null;
  const id = str(v.id);
  const kind = v.kind === 'own' || v.kind === 'stock' ? v.kind : null;
  const status = v.status === 'training' || v.status === 'ready' || v.status === 'failed' ? v.status : null;
  if (!id || !kind || !status) return null;
  const c = isRec(v.consent) ? v.consent : null;
  return {
    id, kind, status, name: str(v.name) || 'Avatar',
    ...(str(v.previewImageUrl)?.startsWith('https://') ? { previewImageUrl: str(v.previewImageUrl) } : {}),
    ...(str(v.error) ? { error: str(v.error) } : {}),
    ...(c && str(c.signedName) ? { consent: { signedName: str(c.signedName) as string, agreedAt: str(c.agreedAt) ?? '', version: str(c.version) ?? '' } } : {}),
  };
}

export function parseAvatars(body: unknown): AvatarsState | null {
  if (!isRec(body) || body.success !== true) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.map(avatarOf).filter((a): a is AvatarItem => a !== null) : []);
  const p = isRec(body.plan) ? body.plan : null;
  const c = isRec(body.consent) ? body.consent : null;
  return {
    available: body.available === true, provider: str(body.provider) ?? null,
    consent: c && str(c.version) && str(c.text) ? { version: str(c.version) as string, text: str(c.text) as string } : null,
    own: list(body.own), stock: list(body.stock), ownVoices: body.ownVoices === true,
    plan: p ? { name: str(p.name) ?? '', minutes: num(p.minutes), used: num(p.used), enforced: p.enforced === true } : null,
  };
}

export function videoOf(v: unknown): AvatarVideoItem | null {
  if (!isRec(v)) return null;
  const status = v.status === 'queued' || v.status === 'rendering' || v.status === 'ready' || v.status === 'failed' ? v.status : null;
  const a = isRec(v.avatar) ? v.avatar : {};
  if (!str(v.id) || !status) return null;
  return {
    id: str(v.id) as string, title: str(v.title) || 'Avatar video', status, progress: Math.max(0, Math.min(1, num(v.progress))),
    avatar: { kind: a.kind === 'own' ? 'own' : 'stock', name: str(a.name) || 'Avatar' }, voice: v.voice === 'cue' ? 'cue' : 'avatar',
    minutes: num(v.minutes), projectId: str(v.projectId) ?? '', createdAt: str(v.createdAt) ?? '',
    ...(str(v.recordingId) ? { recordingId: str(v.recordingId) } : {}), ...(num(v.durationSec) ? { durationSec: num(v.durationSec) } : {}),
    ...(str(v.error) ? { error: str(v.error) } : {}),
  };
}

/** How the server estimates before a video is made (backend utils/avatarRules.ts): the larger of words / 150 and characters / 900. */
export const WORDS_PER_MINUTE = 150;
export const CHARS_PER_MINUTE = 900;
export const SCRIPT_MAX = 5000;

export function estimateMinutes(script: string): number {
  const text = script.trim();
  const words = text.split(/\s+/).filter(Boolean).length;
  if (!words) return 0;
  const chars = text.replace(/\s+/g, ' ').length;
  return Math.max(0.1, Math.ceil(Math.max(words / WORDS_PER_MINUTE, chars / CHARS_PER_MINUTE) * 10) / 10);
}

/** "About 1.2 min of video" under the script box, with what the plan has left when limits are on. */
export function scriptLine(script: string, plan: AvatarPlan | null): string {
  const m = estimateMinutes(script);
  if (!m) return 'Write or paste what the avatar says.';
  const base = `About ${m.toFixed(1)} min of video.`;
  if (!plan?.enforced) return base;
  if (plan.minutes <= 0) return `${base} AI avatar videos are not in the ${plan.name} plan.`;
  const left = Math.max(0, plan.minutes - plan.used);
  return `${base} ${left.toFixed(1)} of ${plan.minutes} min left this month.`;
}

export const isWorking = (v: AvatarVideoItem): boolean => v.status === 'queued' || v.status === 'rendering';

/** The row's status in place, Vercel/Descript style: what is happening, never retry counts. */
export function videoLine(v: AvatarVideoItem): string {
  if (v.status === 'queued') return 'Waiting to start';
  if (v.status === 'rendering') return v.progress >= 0.95 ? 'Saving to your Library' : `Making the video, ${Math.round(Math.max(0.05, v.progress) * 100)}%`;
  if (v.status === 'failed') return v.error || 'It could not be made. Try again.';
  const secs = Math.round(v.durationSec ?? v.minutes * 60);
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} in your Library`;
}

export function avatarLine(a: AvatarItem): string {
  if (a.kind === 'stock') return 'Stock presenter';
  if (a.status === 'training') return 'Being made. This can take a few hours.';
  if (a.status === 'failed') return a.error || 'It could not be made.';
  return a.consent ? `You, signed by ${a.consent.signedName}` : 'You';
}

/** A request key made once per press of Make video, kept for a retry after a lost answer. */
export const newRequestKey = (): string => `av-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
