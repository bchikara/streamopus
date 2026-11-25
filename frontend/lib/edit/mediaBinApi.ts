import { api } from '@/lib/api';
import type { BinFolder } from './api';

/**
 * The media bin's REST calls beyond listing and adding (backend controllers/mediaBinController.ts): folders,
 * renaming and removing an added file, and the owner's other shows. Each answers what changed, or the reason
 * in words for the person.
 */

type Reply<T> = { success?: boolean; status?: number; message?: string } & Partial<T>;
export type Done<T> = { ok: true; value: T } | { ok: false; message: string; edits?: Array<{ id: string; name: string }> };

const NO_ANSWER = 'No connection to Cue. Check your internet and try again.';
function done<T>(r: Reply<Record<string, unknown>>, value: () => T | undefined, fallback: string): Done<T> {
  const v = r.success ? value() : undefined;
  if (v !== undefined) return { ok: true, value: v };
  const edits = Array.isArray(r.edits) ? (r.edits as Array<{ id: string; name: string }>) : undefined;
  return { ok: false, message: r.status === 0 ? NO_ANSWER : r.message || fallback, ...(edits ? { edits } : {}) };
}
const base = (editId: string) => `/api/edits/${editId}/bin`;

export interface OtherShow { id: string; name: string; count: number }

export async function listOtherShows(editId: string): Promise<OtherShow[] | null> {
  const r = (await api.get(`${base(editId)}/shows`)) as Reply<{ shows: OtherShow[] }>;
  return r.success && Array.isArray(r.shows) ? r.shows : null;
}

export async function makeFolder(editId: string, name?: string): Promise<Done<BinFolder>> {
  const r = (await api.post(`${base(editId)}/folders`, name ? { name } : {})) as Reply<{ folder: BinFolder }>;
  return done(r, () => r.folder, 'The folder could not be made. Try again.');
}

export async function renameFolder(editId: string, folderId: string, name: string): Promise<Done<BinFolder>> {
  const r = (await api.patch(`${base(editId)}/folders/${folderId}`, { name })) as Reply<{ folder: BinFolder }>;
  return done(r, () => r.folder, 'The folder could not be renamed. Try again.');
}

export async function removeFolder(editId: string, folderId: string): Promise<Done<number>> {
  const r = (await api.delete(`${base(editId)}/folders/${folderId}`)) as Reply<{ moved: number }>;
  return done(r, () => r.moved ?? 0, 'The folder could not be deleted. Try again.');
}

/** Into a folder, or back to the top level with null. */
export async function moveItem(editId: string, recordingId: string, folderId: string | null): Promise<Done<string | null>> {
  const r = (await api.put(`${base(editId)}/items/${recordingId}/folder`, { folderId })) as Reply<{ folderId: string | null }>;
  return done(r, () => r.folderId ?? null, 'It could not be moved. Try again.');
}

export async function renameItem(editId: string, recordingId: string, name: string): Promise<Done<string>> {
  const r = (await api.patch(`${base(editId)}/items/${recordingId}`, { name })) as Reply<{ name: string }>;
  return done(r, () => r.name, 'It could not be renamed. Try again.');
}

/** Removes an added file from the show (and deletes its file). Refused with the edits that use it. */
export async function removeItem(editId: string, recordingId: string): Promise<Done<true>> {
  const r = (await api.delete(`${base(editId)}/items/${recordingId}`)) as Reply<Record<string, unknown>>;
  return done(r, () => true as const, 'It could not be removed. Try again.');
}
