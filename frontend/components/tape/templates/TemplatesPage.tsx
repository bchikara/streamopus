'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, LayoutTemplate, Share2 } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { BTN_PRIMARY, FOCUS, MENU, MENU_ITEM } from '../ui';
import { EmptyState } from '../states/EmptyState';
import { LoadFailed } from '../states/LoadFailed';
import { CardsSkeleton } from '../states/Skeleton';
import { useApiData } from '@/lib/net/useApiData';
import { KIND_LABEL, loadLibrary, removeShared, shareTemplate, type LibraryTemplate, type TemplateLibrary } from '@/lib/templates/libraryApi';
import { cloneScenes } from '../setups/scenes/templates';
import { createFromScenes, setSetupBrand } from '../setups/api';
import { TemplateCard } from './TemplateCard';

/**
 * Templates shared with the workspace (collab-templates). Pattern: Canva's
 * "Brand templates" and Figma's team library: one page everyone in the team
 * opens, cards with one main action ("Use"), sharing as "publish a copy of
 * yours", and removal for whoever shared it or an owner/admin. Shared
 * templates also appear in the pickers people already use (New setup, Add
 * scenes, the editor's Templates), so this page is the library, not the only
 * way in. Status lines are calm and one line; red only for a real failure.
 */
export function TemplatesPage() {
  const router = useRouter();
  const q = useApiData<TemplateLibrary>('workspace-templates', loadLibrary);
  const lib = q.data;
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const use = async (t: LibraryTemplate) => {
    if (!t.scenes?.length) return;
    setBusy(t.id); setNote(null);
    const r = await createFromScenes(t.name, cloneScenes(t.scenes));
    if (r.setup && t.brandId) await setSetupBrand(r.setup.id, t.brandId);
    if (!r.setup) { setBusy(null); setNote({ text: r.error ?? 'Could not start a setup from this template.', bad: true }); return; }
    router.push(`/dashboard/setups/${r.setup.id}/scenes`);
  };
  const share = async (t: LibraryTemplate) => {
    setBusy(`share-${t.id}`); setNote(null);
    const r = await shareTemplate(t.kind, t.id);
    setBusy(null);
    if (!r.template) { setNote({ text: r.message ?? 'Could not share the template.', bad: true }); return; }
    const made = r.template;
    q.setData((cur) => ({ ...(cur as TemplateLibrary), shared: [made, ...(cur?.shared ?? [])] }));
    setNote({ text: `Shared “${t.name}” with ${lib?.workspace.name ?? 'the workspace'}.` });
  };
  const remove = async (t: LibraryTemplate) => {
    setBusy(t.id); setNote(null);
    const r = await removeShared(t.kind, t.id);
    setBusy(null);
    if (!r.ok) { setNote({ text: r.message ?? 'Could not remove the template.', bad: true }); return; }
    q.setData((cur) => ({ ...(cur as TemplateLibrary), shared: (cur?.shared ?? []).filter((x) => x.id !== t.id) }));
    setNote({ text: `Removed “${t.name}” from the workspace.` });
  };

  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="setups" />
      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        <Link href="/dashboard/setups" className={`flex w-fit items-center gap-1.5 rounded-full text-[14px] text-[#4A4E55] hover:text-black ${FOCUS}`}><ArrowLeft size={16} aria-hidden /> Setups</Link>
        <div className="mt-3 flex flex-wrap items-end gap-4">
          <div className="mr-auto">
            <h1 className="font-tape-display text-[clamp(2.2rem,4.4vw,3.6rem)] font-medium leading-[1] tracking-[-0.03em]">Templates</h1>
            <p className="mt-2 max-w-[62ch] text-[16px] text-[#4A4E55]">
              {lib ? `Shared with everyone in ${lib.workspace.name}.` : 'Shared with everyone in your workspace.'} Setups, scenes and edit looks your team starts from.
            </p>
          </div>
          {lib?.canShare && <ShareMenu own={lib.own} busy={busy} onShare={(t) => void share(t)} />}
        </div>
        {note && <p role={note.bad ? 'alert' : 'status'} className={`mt-5 text-[15px] ${note.bad ? 'text-[#7A1A0B]' : 'text-[#4A4E55]'}`}>{note.text}</p>}
        {!lib && q.error && <LoadFailed className="mt-8" error={q.error} what="the templates" onRetry={q.retry} />}
        {!lib && !q.error && <CardsSkeleton className="mt-10" label="Loading the templates" />}
        {lib && lib.shared.length === 0 && (
          <EmptyState className="mt-8" icon={<LayoutTemplate size={20} />} title="Nothing shared yet."
            body={lib.canShare ? 'Save a setup, scene or edit look as a template, then share it here so everyone starts from the same place.' : 'When someone shares a template with the workspace, it appears here.'} />
        )}
        {lib && lib.shared.length > 0 && (
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Shared templates">
            {lib.shared.map((t) => (
              <TemplateCard key={`${t.kind}-${t.id}`} t={t} busy={busy === t.id} canRemove={lib.canManage || (t.mine && lib.canShare)} onUse={() => void use(t)} onRemove={() => void remove(t)} />
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}

/** "Share a template": the caller's own private templates in one menu; picking one shares a copy. */
function ShareMenu({ own, busy, onShare }: { own: LibraryTemplate[]; busy: string | null; onShare: (t: LibraryTemplate) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" className={BTN_PRIMARY} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Share2 size={16} aria-hidden /> Share a template</button>
      {open && (
        <div role="menu" aria-label="Your templates" className={`${MENU} absolute right-0 z-20 mt-2 max-h-[60vh] w-[320px] overflow-auto`} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
          {own.length === 0 && <p className="px-3 py-2 text-[14px] text-[#4A4E55]">You have no templates of your own yet. Save one from a setup, a scene or the editor first.</p>}
          {own.map((t) => (
            <button key={`${t.kind}-${t.id}`} type="button" role="menuitem" disabled={busy === `share-${t.id}`} className={MENU_ITEM} onClick={() => { setOpen(false); onShare(t); }}>
              <span className="min-w-0 flex-1 truncate">{t.name}</span><span className="text-[12px] text-[#6B6F76]">{KIND_LABEL[t.kind]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
