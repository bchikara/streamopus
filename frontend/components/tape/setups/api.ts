import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import type { Scene } from '@/lib/stage/scene';
import { DEFAULT_BRAND, type Brand } from '@/lib/stage/brand';
import { cloneScenes, type SceneTemplate } from './scenes/templates';

/** Setups over REST (/api/setups). Shapes mirror controllers/setupController.ts. */

export {
  PLATFORMS, PLATFORM_NAME, KEY_HELP, FIXED_URL, SUGGESTED_URL, startUrl, defaultFormat, limitText, limitWarning, outputOf, type Platform,
} from './platforms';
import { defaultFormat, startUrl, type Platform } from './platforms';

/** A signed-in destination's account as the server lists it (null: it was disconnected). */
export interface DestinationAccount { id: string; platform: 'youtube' | 'tiktok' | 'twitch'; name: string; status: 'connected' | 'reconnect'; canLive: boolean }
export interface DestinationLive { privacy: 'public' | 'unlisted' | 'private' | null; madeForKids: boolean; categoryId: string | null; categoryName: string | null }
/** Encoder presets (backend utils/streamPresets.ts). */
export type PresetId = 'auto' | '1080p' | '720p' | '1080p60' | 'vertical' | 'square';
/** YouTube's backup server: fail over to it, send to both, or never. */
export type BackupMode = 'failover' | 'both' | 'off';
export interface SetupDestination {
  id?: string; platform: Platform; label: string | null; rtmpUrl: string; keyLast4?: string; format?: 'landscape' | 'portrait' | 'square'; preset?: PresetId;
  /** Stream delay in seconds (0 = none) and the platform's backup server (backend utils/streamHealth/backup.ts). */
  delaySec?: number; backupMode?: BackupMode;
  /** Going live by signing in (stream-oauth-connect): no key, the account instead. */
  signedIn?: boolean; accountId?: string; account?: DestinationAccount | null; live?: DestinationLive;
}

/** Platforms where Cue can go live by signing in. */
export const SIGN_IN_PLATFORMS = ['youtube', 'twitch'] as const;
export type SignInPlatform = (typeof SIGN_IN_PLATFORMS)[number];
export const canSignIn = (p: Platform): p is SignInPlatform => p === 'youtube' || p === 'twitch';
export interface Setup { id: string; name: string; isDefault: boolean; quality: '720p' | '1080p'; lastUsedAt: string | null; musicOut?: boolean; musicOutSet?: boolean; destinations: SetupDestination[]; scenes: Scene[]; scenesRev?: number; brandId?: string | null }

export interface DestinationDraft {
  id?: string; platform: Platform; label: string; rtmpUrl: string; streamKey: string; keyLast4?: string; format: 'landscape' | 'portrait' | 'square';
  preset: PresetId;
  delaySec: number;
  backupMode: BackupMode;
  /** 'account': go live by signing in with accountId; 'key': the pasted URL and key. */
  mode: 'key' | 'account';
  accountId?: string;
  /** The saved account as the server listed it (null: disconnected), shown even when it is not in this workspace's list. */
  savedAccount?: DestinationAccount | null;
  privacy: 'public' | 'unlisted' | 'private';
  madeForKids: boolean;
  categoryId?: string;
  categoryName?: string;
}
/** musicOut: the creator's choice for "Keep music out of recordings and clips"; null = the default from the destinations (musicOutDefault). */
export interface SetupDraft { id?: string; name: string; quality: '720p' | '1080p'; musicOut?: boolean | null; destinations: DestinationDraft[] }

/** Mirrors backend utils/musicFilter.ts musicKeptOut: on when the setup streams to Twitch or YouTube. */
export const musicOutDefault = (destinations: Array<{ platform: string }>): boolean => destinations.some((d) => d.platform === 'twitch' || d.platform === 'youtube');

type Body = { success?: boolean; message?: string; setups?: Setup[]; setup?: Setup };

export async function listSetups(): Promise<Setup[] | null> {
  const r = (await api.get('/api/setups')) as Body;
  return r.setups ?? null;
}

export async function saveSetup(draft: SetupDraft): Promise<{ setup?: Setup; error?: string }> {
  const payload = {
    name: draft.name,
    quality: draft.quality,
    ...(draft.musicOut !== undefined ? { musicOut: draft.musicOut } : {}),
    destinations: draft.destinations.map(destinationPayload),
  };
  const r = (draft.id ? await api.put(`/api/setups/${draft.id}`, payload) : await api.post('/api/setups', payload)) as Body;
  return r.setup ? { setup: r.setup } : { error: r.message ?? 'Could not save the setup.' };
}

function destinationPayload(d: DestinationDraft) {
  const base = { id: d.id, platform: d.platform, label: d.label, format: d.format, preset: d.preset, delaySec: d.delaySec, backupMode: d.backupMode };
  if (d.mode === 'account' && canSignIn(d.platform)) {
    return { ...base, accountId: d.accountId ?? '', live: d.platform === 'youtube' ? { privacy: d.privacy, madeForKids: d.madeForKids } : { categoryId: d.categoryId, categoryName: d.categoryName } };
  }
  return { ...base, rtmpUrl: d.rtmpUrl, streamKey: d.streamKey || undefined };
}

/** A blank destination: YouTube by signing in when this server can, else by key. */
export function newDestination(platform: Platform, signIn: boolean): DestinationDraft {
  return { platform, label: '', rtmpUrl: startUrl(platform), streamKey: '', format: defaultFormat(platform), preset: 'auto', delaySec: 0, backupMode: 'failover', mode: signIn && canSignIn(platform) ? 'account' : 'key', privacy: 'public', madeForKids: false };
}

export const deleteSetup = (id: string) => api.delete(`/api/setups/${id}`);
export const makeDefault = (id: string) => api.post(`/api/setups/${id}/default`, {});

export function toDraft(s: Setup): SetupDraft {
  return {
    id: s.id, name: s.name, quality: s.quality, musicOut: s.musicOutSet ? Boolean(s.musicOut) : null,
    destinations: s.destinations.map((d) => ({
      id: d.id, platform: d.platform, label: d.label ?? '', rtmpUrl: d.signedIn ? startUrl(d.platform) : d.rtmpUrl, streamKey: '', keyLast4: d.keyLast4 || undefined, format: d.format ?? defaultFormat(d.platform), preset: d.preset ?? 'auto',
      delaySec: d.delaySec ?? 0, backupMode: d.backupMode ?? 'failover',
      mode: d.signedIn ? 'account' as const : 'key' as const, accountId: d.accountId, ...(d.signedIn ? { savedAccount: d.account ?? null } : {}),
      privacy: d.live?.privacy ?? 'public', madeForKids: d.live?.madeForKids ?? false, categoryId: d.live?.categoryId ?? undefined, categoryName: d.live?.categoryName ?? undefined,
    })),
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

// Brand kits (lib/stage/brand.ts): shared by any of the user's setups.
type BrandBody = { success?: boolean; message?: string; brands?: Brand[]; brand?: Brand };
export async function listBrands(): Promise<Brand[]> {
  const r = (await api.get('/api/brands')) as BrandBody;
  return r.brands ?? [];
}
export async function saveBrand(b: Brand): Promise<{ brand?: Brand; error?: string }> {
  const r = (b.id ? await api.put(`/api/brands/${b.id}`, b) : await api.post('/api/brands', b)) as BrandBody;
  return r.brand ? { brand: r.brand } : { error: r.message ?? 'Could not save the brand.' };
}
export const deleteBrand = (id: string) => api.delete(`/api/brands/${id}`);
/** Owners and admins: the kit every new setup, clip, audiogram and webinar page starts from. */
export async function makeDefaultBrand(id: string): Promise<boolean> {
  return Boolean(((await api.post(`/api/brands/${id}/default`, {})) as BrandBody).success);
}
/** Adds an uploaded font (WOFF2, WOFF, TTF or OTF, checked by the server by its content). */
export async function uploadBrandFont(id: string, file: File, family: string): Promise<{ brand?: Brand; error?: string }> {
  const form = new FormData();
  form.append('file', file);
  if (family.trim()) form.append('family', family.trim());
  try {
    const token = localStorage.getItem('token');
    const r = await fetch(`${API_BASE_URL}/api/brands/${id}/fonts`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
    const body = (await r.json().catch(() => ({}))) as BrandBody;
    return body.brand ? { brand: body.brand } : { error: body.message ?? 'Could not add that font.' };
  } catch {
    return { error: 'Could not reach Cue. Try again.' };
  }
}
export async function setSetupBrand(setupId: string, brandId: string | null): Promise<Setup | null> {
  const r = (await api.put(`/api/setups/${setupId}`, { brandId })) as Body;
  return r.setup ?? null;
}
/** The brand a setup draws with: its own kit, else the workspace's default kit (as the server does, services/brandKits.ts), else Cue's look. */
export const brandOf = (setup: Pick<Setup, 'brandId'>, brands: Brand[]): Brand => brands.find((b) => b.id === setup.brandId) ?? brands.find((b) => b.isDefault) ?? DEFAULT_BRAND;

// The user's own templates: scene presets and whole setups (S1b).
export interface UserTemplate { id: string; kind: 'scene' | 'setup'; name: string; scenes: Scene[]; brandId: string | null; createdAt: string }
type TemplateBody = { success?: boolean; message?: string; templates?: UserTemplate[]; template?: UserTemplate };
export async function listTemplates(): Promise<UserTemplate[]> {
  const r = (await api.get('/api/templates')) as TemplateBody;
  return r.templates ?? [];
}
export async function saveTemplate(t: { kind: 'scene' | 'setup'; name: string; scenes: Scene[]; brandId?: string | null }): Promise<{ template?: UserTemplate; error?: string }> {
  const r = (await api.post('/api/templates', t)) as TemplateBody;
  return r.template ? { template: r.template } : { error: r.message ?? 'Could not save the template.' };
}
export const deleteTemplate = (id: string) => api.delete(`/api/templates/${id}`);
/** A saved template in the same shape as the starter show types, so both pickers list them together. */
export const asSceneTemplate = (t: UserTemplate): SceneTemplate => ({
  id: t.id, name: t.name, hero: Math.max(0, t.scenes.findIndex((s) => s.layers.some((l) => l.type === 'grid' || l.type === 'person'))),
  forWho: t.kind === 'scene' ? 'Your scene preset' : `Your setup template · ${t.scenes.length} scene${t.scenes.length === 1 ? '' : 's'}`,
  scenes: () => cloneScenes(t.scenes), mine: { kind: t.kind, brandId: t.brandId },
});
