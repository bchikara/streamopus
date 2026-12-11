import { api } from '@/lib/api';

/**
 * Version history of setups, posts and webinar pages over REST
 * (/api/versions/:kind/:id, backend controllers/docVersionController.ts).
 * Shapes mirror the backend's `view`.
 */

export type VersionKind = 'setup' | 'post' | 'webinar-page';

export interface DocVersionRow {
  id: string;
  seq: number;
  name: string;
  auto: boolean;
  note: 'original' | 'restored' | null;
  restoredFrom: number | null;
  summary: string[];
  createdAt: string;
  author: string;
  current: boolean;
}

export interface DocHistory { versions: DocVersionRow[]; canEdit: boolean; limits: { versionDays: number; namedVersions: number } }

type Body = { success?: boolean; message?: string; versions?: DocVersionRow[]; canEdit?: boolean; limits?: DocHistory['limits'] };
const base = (kind: VersionKind, id: string) => `/api/versions/${kind}/${encodeURIComponent(id)}`;

export async function listDocVersions(kind: VersionKind, id: string): Promise<DocHistory | null> {
  const r = (await api.get(base(kind, id))) as Body;
  return r.success && r.versions ? { versions: r.versions, canEdit: Boolean(r.canEdit), limits: r.limits ?? { versionDays: 0, namedVersions: 0 } } : null;
}

export type Done = { ok: true } | { ok: false; message: string };
const done = (r: Body, fallback: string): Done => (r.success ? { ok: true } : { ok: false, message: r.message ?? fallback });

export const nameCurrent = async (kind: VersionKind, id: string, name: string): Promise<Done> => done((await api.post(base(kind, id), { name })) as Body, 'Could not name this version.');
export const renameDocVersion = async (kind: VersionKind, id: string, vid: string, name: string): Promise<Done> => done((await api.patch(`${base(kind, id)}/${vid}`, { name })) as Body, 'Could not rename it.');
export const deleteDocVersion = async (kind: VersionKind, id: string, vid: string): Promise<Done> => done((await api.delete(`${base(kind, id)}/${vid}`)) as Body, 'Could not delete it.');
export const restoreDocVersion = async (kind: VersionKind, id: string, vid: string): Promise<Done> => done((await api.post(`${base(kind, id)}/${vid}/restore`, {})) as Body, 'Could not restore it.');

/** How a version is named in the list: its own name, else what it is. */
export function versionTitle(v: Pick<DocVersionRow, 'name' | 'note' | 'seq'>): string {
  if (v.name) return v.name;
  return v.note === 'original' ? 'Original' : `Version ${v.seq}`;
}
