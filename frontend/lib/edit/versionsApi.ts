import { api } from '@/lib/api';
import type { EditDoc } from './doc';

/** Versions of an edit over REST (/api/edits/:id/versions). Shapes mirror backend controllers/editVersionController.ts. */

/** `current`: holds the same document as the edit has now. `duration`: edited length, seconds. */
/** `summary`: what changed from the version before it (backend utils/editVersionDiff.ts); absent on versions kept before summaries. */
export interface VersionSummary { id: string; name: string; auto: boolean; duration: number; docHash: string; createdAt: string; current: boolean; summary?: string[] }

type Reply<T> = { success?: boolean; status?: number; message?: string } & Partial<T>;

export async function listVersions(editId: string): Promise<VersionSummary[] | null> {
  const r = (await api.get(`/api/edits/${editId}/versions`)) as Reply<{ versions: VersionSummary[] }>;
  return r.success && Array.isArray(r.versions) ? r.versions : null;
}

export async function getVersion(editId: string, id: string): Promise<(VersionSummary & { doc: EditDoc }) | null> {
  const r = (await api.get(`/api/edits/${editId}/versions/${id}`)) as Reply<{ version: VersionSummary & { doc: EditDoc } }>;
  return r.success && r.version ? r.version : null;
}

/** Keeps the edit as saved now under a name. */
export async function saveVersion(editId: string, name: string): Promise<{ ok: boolean; message?: string }> {
  const r = (await api.post(`/api/edits/${editId}/versions`, { name })) as Reply<{ id: string }>;
  return { ok: Boolean(r.success), message: r.message };
}

/** Keeps a document as an automatic version (what was on screen before a big one-shot change). */
export async function keepAutoVersion(editId: string, doc: EditDoc, name: string): Promise<boolean> {
  return Boolean(((await api.post(`/api/edits/${editId}/versions`, { auto: true, name, doc })) as Reply<object>).success);
}

export async function renameVersion(editId: string, id: string, name: string): Promise<boolean> {
  return Boolean(((await api.patch(`/api/edits/${editId}/versions/${id}`, { name })) as Reply<object>).success);
}

export async function deleteVersion(editId: string, id: string): Promise<boolean> {
  return Boolean(((await api.delete(`/api/edits/${editId}/versions/${id}`)) as Reply<object>).success);
}

/** The server keeps the edit as saved now as an automatic version, then answers with the chosen version's document. */
export async function restoreVersion(editId: string, id: string): Promise<{ doc?: EditDoc; message?: string }> {
  const r = (await api.post(`/api/edits/${editId}/versions/${id}/restore`)) as Reply<{ doc: EditDoc }>;
  return r.success && r.doc ? { doc: r.doc } : { message: r.message };
}
