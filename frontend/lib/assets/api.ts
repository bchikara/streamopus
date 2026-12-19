import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import type { LibrarySound } from '@/lib/edit/soundsApi';
import type { Asset, AssetFolder, AssetStorage, Usage } from './library';
import { LoadError, failureOfStatus } from '@/lib/net/loadError';

/** The asset library over REST (/api/assets). Shapes mirror backend controllers/assetController.ts. */

type Reply<T> = { success?: boolean; status?: number; message?: string } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; usages?: Usage[] };

const fail = <T>(r: Reply<unknown>, fallback: string): Result<T> => ({ ok: false, message: r.message || fallback });

export interface LibraryData { assets: Asset[]; folders: AssetFolder[]; storage: AssetStorage }

/** The library, or why it could not be loaded (shown with the shared LoadFailed). */
export async function loadLibrary(): Promise<LibraryData | LoadError> {
  const r = (await api.get('/api/assets')) as Reply<LibraryData>;
  if (r.success && Array.isArray(r.assets) && Array.isArray(r.folders) && r.storage) return { assets: r.assets, folders: r.folders, storage: r.storage };
  return r.success === false ? failureOfStatus(r.status ?? 0, r.message) : new LoadError('server', 200, 'Unexpected reply');
}

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
export const ACCEPT_ANY = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,video/mp4,video/webm,video/quicktime,.mov,audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,.mp3,.wav,.m4a,.aac,.ogg';

/** A file straight into the library, optionally into a folder. */
export async function uploadToLibrary(file: File, folderId: string | null): Promise<Result<Asset>> {
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, message: 'Files can be up to 100 MB.' };
  const form = new FormData();
  form.append('name', file.name);
  if (folderId) form.append('folderId', folderId);
  form.append('file', file);
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  const res = await fetch(`${API_BASE_URL}/api/assets`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form }).catch(() => null);
  if (!res) return { ok: false, message: 'Could not reach Cue. Check your connection and try again.' };
  const r = (await res.json().catch(() => ({}))) as Reply<{ asset: Asset }>;
  return res.ok && r.asset ? { ok: true, value: r.asset } : fail(r, 'Upload failed. Try again.');
}

export async function updateAsset(id: string, patch: { name?: string; tags?: string[]; folderId?: string | null }): Promise<Result<Asset>> {
  const r = (await api.patch(`/api/assets/${id}`, patch)) as Reply<{ asset: Asset }>;
  return r.success && r.asset ? { ok: true, value: r.asset } : fail(r, 'Could not save that change.');
}

export async function assetUsage(id: string): Promise<Usage[] | null> {
  const r = (await api.get(`/api/assets/${id}/usage`)) as Reply<{ usages: Usage[] }>;
  return r.success && Array.isArray(r.usages) ? r.usages : null;
}

/** Without `force`, a file in use answers with the places instead of being deleted. */
export async function deleteAsset(id: string, force: boolean): Promise<Result<true>> {
  const r = (await api.delete(`/api/assets/${id}${force ? '?force=1' : ''}`)) as Reply<{ usages: Usage[] }>;
  if (r.success) return { ok: true, value: true };
  return { ok: false, message: r.message || 'Could not delete that file.', usages: Array.isArray(r.usages) ? r.usages : undefined };
}

/** An address a scene, brand, edit background or audiogram can load. */
export async function assetForScene(id: string): Promise<Result<string>> {
  const r = (await api.post(`/api/assets/${id}/use`, { for: 'scene' })) as Reply<{ url: string }>;
  return r.success && typeof r.url === 'string' ? { ok: true, value: r.url } : fail(r, 'Could not use that file here.');
}

/** The file as one of the editor's sounds. */
export async function assetAsEditorSound(id: string): Promise<Result<LibrarySound>> {
  const r = (await api.post(`/api/assets/${id}/use`, { for: 'editor-sound' })) as Reply<{ sound: LibrarySound }>;
  return r.success && r.sound ? { ok: true, value: r.sound } : fail(r, 'Could not add that sound.');
}

/** The file as media of the edit's show (it appears in the media bin). */
export async function assetIntoBin(id: string, editId: string): Promise<Result<string>> {
  const r = (await api.post(`/api/assets/${id}/use`, { for: 'bin', editId })) as Reply<{ recordingId: string }>;
  return r.success && r.recordingId ? { ok: true, value: r.recordingId } : fail(r, 'Could not add that file to the show.');
}

export async function createFolder(name: string | null, parentId: string | null): Promise<Result<AssetFolder>> {
  const r = (await api.post('/api/assets/folders', { ...(name ? { name } : {}), parentId })) as Reply<{ folder: AssetFolder }>;
  return r.success && r.folder ? { ok: true, value: r.folder } : fail(r, 'The folder could not be made.');
}

export async function updateFolder(id: string, patch: { name?: string; parentId?: string | null }): Promise<Result<AssetFolder>> {
  const r = (await api.patch(`/api/assets/folders/${id}`, patch)) as Reply<{ folder: AssetFolder }>;
  return r.success && r.folder ? { ok: true, value: r.folder } : fail(r, 'Could not save the folder.');
}

export async function deleteFolder(id: string): Promise<Result<true>> {
  const r = (await api.delete(`/api/assets/folders/${id}`)) as Reply<object>;
  return r.success ? { ok: true, value: true } : fail(r, 'Could not delete the folder.');
}
