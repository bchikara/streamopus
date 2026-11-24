import { api } from '@/lib/api';
import type { EditTemplate, TemplateLook } from './templates';

/** Edit templates over REST (/api/edit-templates). Shapes mirror backend controllers/editTemplateController.ts. */

type Reply<T> = { success?: boolean; status?: number; message?: string } & Partial<T>;
/** Where the template is listed or saved from: an edit (in the editor) or a take (in the Library); the show is theirs. */
export type TemplateWhere = { editId: string } | { recordingId: string };

const query = (w: TemplateWhere) => ('editId' in w ? `editId=${encodeURIComponent(w.editId)}` : `recordingId=${encodeURIComponent(w.recordingId)}`);

/** The person's templates for this show and for every show; null when they could not be loaded. */
export async function listTemplates(where: TemplateWhere): Promise<EditTemplate[] | null> {
  const r = (await api.get(`/api/edit-templates?${query(where)}`)) as Reply<{ templates: EditTemplate[] }>;
  return r.success && Array.isArray(r.templates) ? r.templates : null;
}

export async function saveTemplate(body: { name: string; look: TemplateLook; showOnly: boolean; from?: string } & TemplateWhere): Promise<{ template?: EditTemplate; message?: string }> {
  const r = (await api.post('/api/edit-templates', body)) as Reply<{ template: EditTemplate }>;
  return r.success && r.template ? { template: r.template } : { message: r.message || 'The template could not be saved. Try again.' };
}

export async function updateTemplate(id: string, patch: { name?: string; look?: TemplateLook; showOnly?: boolean } & Partial<{ editId: string }>): Promise<{ template?: EditTemplate; message?: string }> {
  const r = (await api.patch(`/api/edit-templates/${id}`, patch)) as Reply<{ template: EditTemplate }>;
  return r.success && r.template ? { template: r.template } : { message: r.message || 'The template could not be changed. Try again.' };
}

export async function deleteTemplate(id: string): Promise<boolean> {
  return Boolean(((await api.delete(`/api/edit-templates/${id}`)) as Reply<object>).success);
}
