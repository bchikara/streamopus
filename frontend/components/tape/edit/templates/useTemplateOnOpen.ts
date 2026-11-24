'use client';

import { useEffect, useRef, useState } from 'react';
import { builtinById } from '@/lib/edit/templateBuiltins';
import type { EditTemplate } from '@/lib/edit/templates';
import { listTemplates } from '@/lib/edit/templatesApi';
import type { Editor } from '../editor';
import { applyIn, TEMPLATES_PANEL, useTalks } from './useTemplates';

/**
 * A new edit started from a template in the Library (`?template=<id>` in the address): the template
 * is applied once, as one undo step, as soon as the editor knows who talks when, and the Templates
 * panel opens so the person sees what it did. The address loses the parameter, so a reload never
 * applies it twice. (CapCut and Canva open a template already applied; here it lands on the
 * person's own take.)
 */

const readParam = (): string | null => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('template'));

function dropParam(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete('template');
  window.history.replaceState(window.history.state, '', url.toString());
}

export function useTemplateOnOpen(editor: Editor | null): void {
  const [wanted] = useState(readParam);
  const [template, setTemplate] = useState<EditTemplate | null>(null);
  const done = useRef(false);
  const talks = useTalks(wanted ? editor : null);
  const editId = editor?.editId;

  useEffect(() => {
    if (!wanted || !editId) return;
    const builtin = builtinById(wanted);
    if (builtin) { setTemplate(builtin); return; }
    let alive = true;
    void listTemplates({ editId }).then((list) => {
      if (!alive) return;
      const own = list?.find((t) => t.id === wanted);
      if (own) setTemplate(own); else { done.current = true; dropParam(); }
    });
    return () => { alive = false; };
  }, [wanted, editId]);

  useEffect(() => {
    if (done.current || !editor || !template || !talks.ready) return;
    done.current = true;
    dropParam();
    applyIn(editor, template, talks.talks);
    editor.show(TEMPLATES_PANEL);
  }, [editor, template, talks]);
}
