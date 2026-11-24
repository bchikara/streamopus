'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Talk } from '@/lib/edit/follow';
import { applyTemplate, type ApplyContext } from '@/lib/edit/templateApply';
import { BUILTIN_TEMPLATES } from '@/lib/edit/templateBuiltins';
import type { EditTemplate, TemplateLook, TemplatePart } from '@/lib/edit/templates';
import { deleteTemplate, listTemplates, saveTemplate, updateTemplate } from '@/lib/edit/templatesApi';
import { logger } from '@/lib/logger';
import type { Editor } from '../editor';
import { listen } from '../layout/useFollow';

/**
 * The Templates panel's data: the person's own templates (this show and every show), the built-in
 * ones, who talks when in the take (for names and Follow the speaker), and the commands. Applying
 * is one `store.commit`, so one Undo takes the whole template back.
 */

export const TEMPLATES_PANEL = 'templates';

/** Who talks when, read once per take (the transcript, else each voice), shared by every template applied in this visit. */
const heardCache = new Map<string, Promise<Talk[]>>();

export function useTalks(editor: Editor | null): { talks: Talk[]; ready: boolean } {
  const [state, setState] = useState<{ talks: Talk[]; ready: boolean }>({ talks: [], ready: false });
  const latest = useRef(editor);
  useEffect(() => { latest.current = editor; }, [editor]);
  const key = editor?.source.recordingId;
  useEffect(() => {
    const ed = latest.current;
    if (!key || !ed) return;
    let alive = true;
    let job = heardCache.get(key);
    if (!job) {
      job = listen(ed).then((h) => h.talks).catch((e: unknown) => { logger.warn('templates: could not hear who talks', e); heardCache.delete(key); return []; });
      heardCache.set(key, job);
    }
    void job.then((talks) => { if (alive) setState({ talks, ready: true }); });
    return () => { alive = false; };
  }, [key]);
  return state;
}

/** What a template is applied with in this editor. */
export function contextOf(editor: Editor, talks: ReadonlyArray<Talk>): ApplyContext {
  const { source } = editor;
  return {
    duration: source.duration, people: source.people, talks,
    chapters: editor.pins.filter((p) => p.kind === 'chapter').map((p) => ({ at: p.at, label: p.label })),
    take: source.title, show: source.show,
  };
}

/** Applies a template as one undo step; answers how many parts changed. */
export function applyIn(editor: Editor, t: Pick<EditTemplate, 'name' | 'look'>, talks: ReadonlyArray<Talk>, parts?: ReadonlySet<TemplatePart>): number {
  const { store } = editor;
  const made = applyTemplate(store.current(), t.look, contextOf(editor, talks), parts);
  if (made.changes.length === 0) { store.say('This edit already has that look.'); return 0; }
  store.commit(made.doc, `Applied template “${t.name}”`);
  store.say(`Applied “${t.name}”. Undo takes it back.`);
  return made.changes.length;
}

export type Saved = { ok: true; template: EditTemplate } | { ok: false; message: string };

export function useTemplates(editor: Editor) {
  const [own, setOwn] = useState<EditTemplate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const where = { editId: editor.editId };
  const editId = editor.editId;

  const load = useCallback(async () => {
    setFailed(false);
    const list = await listTemplates({ editId });
    if (list) setOwn(list); else setFailed(true);
  }, [editId]);
  useEffect(() => { void load(); }, [load]);

  const save = async (name: string, look: TemplateLook, showOnly: boolean, from?: string): Promise<Saved> => {
    const r = await saveTemplate({ ...where, name, look, showOnly, ...(from ? { from } : {}) });
    if (!r.template) return { ok: false, message: r.message ?? 'The template could not be saved.' };
    setOwn((cur) => [r.template as EditTemplate, ...(cur ?? [])]);
    return { ok: true, template: r.template };
  };
  const update = async (id: string, patch: { name?: string; look?: TemplateLook; showOnly?: boolean }): Promise<Saved> => {
    const r = await updateTemplate(id, { ...patch, ...(patch.showOnly ? where : {}) });
    if (!r.template) return { ok: false, message: r.message ?? 'The template could not be changed.' };
    setOwn((cur) => (cur ?? []).map((t) => (t.id === id ? (r.template as EditTemplate) : t)));
    return { ok: true, template: r.template };
  };
  const remove = async (id: string): Promise<boolean> => {
    const ok = await deleteTemplate(id);
    if (ok) setOwn((cur) => (cur ?? []).filter((t) => t.id !== id));
    return ok;
  };
  return { own, failed, reload: load, builtins: BUILTIN_TEMPLATES, save, update, remove };
}
export type Templates = ReturnType<typeof useTemplates>;
