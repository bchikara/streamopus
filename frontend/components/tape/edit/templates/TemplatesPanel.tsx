'use client';

import { useState } from 'react';
import { BookmarkPlus } from 'lucide-react';
import { fontsHref } from '@/lib/stage/brand';
import { describeLook, type EditTemplate } from '@/lib/edit/templates';
import { BTN_SECONDARY, CARD_PICK, CHIP } from '@/components/tape/ui';
import { CardsSkeleton } from '@/components/tape/states/Skeleton';
import type { Editor } from '../editor';
import { useEditorKit, type EditorKit } from '../overlays/kit';
import { ApplyPreview } from './ApplyPreview';
import { HINT, SaveForm } from './SaveForm';
import { TemplateThumb } from './TemplateThumb';
import { useTalks, useTemplates } from './useTemplates';

/**
 * Templates: the look of an edit kept for a show (titles and where they go, captions, layout,
 * transitions, music bed / intro / outro, clean-up and voice, colour, export preset), applied to
 * another edit in one click. Reference products: Kapwing "Save as Brand Template" (save from a
 * finished project), Descript layouts (apply keeps your footage and text), Riverside "Apply brand"
 * and theme presets (one click, drawn in the brand kit), Canva and iMovie template browsers (a
 * gallery of live thumbnails). It sits in the side panel like every other editor tool, never a
 * blocking dialog; picking a card opens what it would change before anything happens.
 * Data and commands: useTemplates.ts; the rules: lib/edit/templates.ts and templateApply.ts.
 */

const H3 = 'px-1 text-[12px] font-semibold';

function Card({ t, kit, editor, onOpen }: { t: EditTemplate; kit: EditorKit; editor: Editor; onOpen: (t: EditTemplate) => void }) {
  const lines = describeLook(t.look).slice(0, 3).map((l) => l.text).join(' · ');
  return (
    <button type="button" data-testid="template-card" data-template={t.id} onClick={() => onOpen(t)} className={`${CARD_PICK} flex w-full flex-col gap-1.5 text-left`}>
      <TemplateThumb look={t.look} brand={kit.brand} fallback={editor.store.doc.format} />
      <span className="flex items-center gap-1.5 px-0.5">
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight">{t.name}</span>
        {t.showOnly && <span className={`${CHIP} !px-2 !text-[11px]`}>This show</span>}
      </span>
      <span className="line-clamp-2 px-0.5 text-[11px] leading-tight text-[#6B6F76]">{t.hint ?? lines}</span>
    </button>
  );
}

function Own({ list, failed, onRetry, kit, editor, onOpen }: { list: EditTemplate[] | null; failed: boolean; onRetry: () => void; kit: EditorKit; editor: Editor; onOpen: (t: EditTemplate) => void }) {
  if (failed) return <p className={HINT}>Your templates could not be loaded. <button type="button" onClick={onRetry} className="font-semibold text-black underline">Try again</button></p>;
  if (!list) return <CardsSkeleton label="Loading your templates" count={2} />;
  if (list.length === 0) return <p className={HINT} data-testid="templates-empty">None yet. Make this edit look the way your show should, then save its look; or copy a starting point below.</p>;
  return <div className="grid grid-cols-2 gap-2">{list.map((t) => <Card key={t.id} t={t} kit={kit} editor={editor} onOpen={onOpen} />)}</div>;
}

export function TemplatesPanel({ editor }: { editor: Editor }) {
  const kit = useEditorKit();
  const templates = useTemplates(editor);
  const talks = useTalks(editor);
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const all = [...(templates.own ?? []), ...templates.builtins];
  const current = open ? all.find((t) => t.id === open) : undefined;

  if (current) {
    return (
      <>
        <link rel="stylesheet" href={fontsHref(kit.brand)} />
        <ApplyPreview key={current.id} editor={editor} template={current} templates={templates} talks={talks} onBack={() => setOpen(null)} onOpen={(t) => setOpen(t.id)} />
      </>
    );
  }
  return (
    <div className="space-y-4 p-3" data-testid="templates-panel">
      <link rel="stylesheet" href={fontsHref(kit.brand)} />
      {saving ? (
        <section className="space-y-2">
          <h3 className={H3}>Save this edit’s look</h3>
          <SaveForm editor={editor} templates={templates} onCancel={() => setSaving(false)} onDone={(t) => { setSaving(false); editor.store.say(`Saved template “${t.name}”`); }} />
        </section>
      ) : (
        <button type="button" data-testid="template-save-open" onClick={() => setSaving(true)} className={`${BTN_SECONDARY} w-full !text-[13px]`}><BookmarkPlus size={14} aria-hidden /> Save this edit’s look as a template</button>
      )}
      <section className="space-y-1.5">
        <h3 className={H3}>Your templates</h3>
        <Own list={templates.own} failed={templates.failed} onRetry={() => void templates.reload()} kit={kit} editor={editor} onOpen={(t) => setOpen(t.id)} />
      </section>
      <section className="space-y-1.5">
        <h3 className={H3}>Starting points</h3>
        <p className={HINT}>Drawn in {kit.brand.name ? `“${kit.brand.name}”` : 'your brand kit'}. Applying one adds and restyles; it never removes your cuts or words.</p>
        <div className="grid grid-cols-2 gap-2">{templates.builtins.map((t) => <Card key={t.id} t={t} kit={kit} editor={editor} onOpen={(x) => setOpen(x.id)} />)}</div>
      </section>
    </div>
  );
}
