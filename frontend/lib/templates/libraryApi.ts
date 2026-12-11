import { api } from '@/lib/api';
import type { Scene } from '@/lib/stage/scene';

/** The workspace templates library over REST (/api/workspace-templates). Shapes mirror backend services/workspaceTemplates.ts. */

export type TemplateKind = 'setup' | 'scene' | 'edit';
export interface LibraryTemplate {
  id: string; kind: TemplateKind; name: string; by: { id: string; name: string }; at: string; mine: boolean;
  scenes?: Scene[]; brandId?: string | null; sceneCount?: number;
}
export interface TemplateLibrary {
  workspace: { id: string; name: string; personal: boolean };
  canShare: boolean; canManage: boolean; shared: LibraryTemplate[]; own: LibraryTemplate[];
}

type Reply<T> = { success?: boolean; status?: number; message?: string } & Partial<T>;

export const KIND_LABEL: Record<TemplateKind, string> = { setup: 'Setup', scene: 'Scene', edit: 'Edit look' };

export async function loadLibrary(): Promise<TemplateLibrary> {
  const r = (await api.get('/api/workspace-templates')) as Reply<TemplateLibrary>;
  if (!r.success || !r.workspace || !Array.isArray(r.shared) || !Array.isArray(r.own)) throw new Error(r.message || 'Could not load the templates.');
  return { workspace: r.workspace, canShare: Boolean(r.canShare), canManage: Boolean(r.canManage), shared: r.shared, own: r.own };
}

export async function shareTemplate(kind: TemplateKind, id: string): Promise<{ template?: LibraryTemplate; message?: string }> {
  const r = (await api.post('/api/workspace-templates', { kind, id })) as Reply<{ template: LibraryTemplate }>;
  return r.success && r.template ? { template: r.template } : { message: r.message || 'Could not share the template.' };
}

export async function removeShared(kind: TemplateKind, id: string): Promise<{ ok: boolean; message?: string }> {
  const r = (await api.delete(`/api/workspace-templates/${kind}/${id}`)) as Reply<object>;
  return r.success ? { ok: true } : { ok: false, message: r.message || 'Could not remove the template.' };
}
