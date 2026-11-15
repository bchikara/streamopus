'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Check, Copy, LayoutTemplate, Loader2, Pencil, Plus, Radio, Star, Users } from 'lucide-react';
import Link from 'next/link';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { NewSetupDialog } from './NewSetupDialog';
import { ScenesOverview } from './ScenesOverview';
import { SetupEditor } from './SetupEditor';
import { SetupGallery, usedText, type CardActions } from './SetupGallery';
import { asSceneTemplate, listTemplates, saveTemplate, setSetupBrand, type UserTemplate, brandOf, listBrands, createFromScenes, deleteSetup, duplicateSetup, listSetups, makeDefault, renameSetup, saveSetup, toDraft, type Setup, type SetupDraft } from './api';
import type { SceneTemplate } from './scenes/templates';
import { BrandPanel } from './BrandPanel';
import { useStartLive } from '../golive/useStartLive';
import type { Brand } from '@/lib/stage/brand';

/**
 * Setups: reusable go-live kits, like OBS scene collections and profiles
 * (docs/APP_STRUCTURE_RESEARCH.md, docs/setups). The page is a gallery of
 * setups; one setup opens to its scenes and destinations. New setups start
 * from a show type, and stream keys can come later.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
type Mode = 'scenes' | 'destinations' | 'brand';

function useSetups() {
  const [setups, setSetups] = useState<Setup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => { const l = await listSetups(); if (l) setSetups(l); else setFailed(true); return l; }, []);
  useEffect(() => { void load(); }, [load]);
  const replace = (s: Setup) => setSetups((cur) => cur?.map((x) => (x.id === s.id ? s : x)) ?? null);
  return { setups, failed, load, replace };
}

function Detail({ setup, mode, go, onSaved, onChanged, brands, onBrands, onTemplate }: { setup: Setup; mode: Mode; go: (m: Mode | null) => void; onSaved: (s: Setup) => void; onChanged: () => void; brands: Brand[]; onBrands: (b: Brand[]) => void; onTemplate: (t: UserTemplate) => void }) {
  const [templated, setTemplated] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const { start, busy } = useStartLive();
  const saveAsTemplate = async () => {
    setTemplated('saving');
    const r = await saveTemplate({ kind: 'setup', name: setup.name, scenes: setup.scenes, brandId: setup.brandId ?? null });
    if (r.template) { onTemplate(r.template); setTemplated('saved'); } else setTemplated('error');
  };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const save = async (d: SetupDraft) => {
    setSaving(true); setError(null);
    const r = await saveSetup(d);
    setSaving(false);
    if (r.error) setError(r.error); else if (r.setup) onSaved(r.setup);
  };
  return (
    <>
      <button type="button" onClick={() => go(null)} className={`mt-6 flex items-center gap-1.5 rounded-full text-[14px] text-[#4A4E55] hover:text-black ${FOCUS}`}><ArrowLeft size={16} /> All setups</button>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h2 className="font-tape-display text-[clamp(1.8rem,3vw,2.6rem)] font-medium leading-tight tracking-[-0.02em]">{setup.name}</h2>
        {setup.isDefault && <span className="rounded-full bg-[#C7F000] px-2.5 py-0.5 text-[12px] font-semibold">Default</span>}
        <span className="text-[14px] text-[#6B6F76]">{setup.quality} · {usedText(setup.lastUsedAt)}</span>
        <div className="ml-auto flex gap-2">
          {!setup.isDefault && <button type="button" onClick={() => void makeDefault(setup.id).then(onChanged)} className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-[#C9CDD2] px-3.5 py-2 text-[14px] font-medium hover:border-black ${FOCUS}`}><Star size={15} /> Make default</button>}
          <button type="button" disabled={templated === 'saving'} onClick={() => void saveAsTemplate()} title="Save these scenes and this brand as a template for new setups (stream keys are not included)"
            className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-[#C9CDD2] px-3.5 py-2 text-[14px] font-medium hover:border-black disabled:opacity-50 ${FOCUS}`}>
            {templated === 'saved' ? <Check size={15} /> : <LayoutTemplate size={15} />}{templated === 'saved' ? 'Saved as template' : templated === 'error' ? 'Could not save. Retry' : 'Save as template'}
          </button>
          <button type="button" onClick={() => void duplicateSetup(setup.id).then(onChanged)} className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-[#C9CDD2] px-3.5 py-2 text-[14px] font-medium hover:border-black ${FOCUS}`}><Copy size={15} /> Duplicate</button>
          <Link href={`/dashboard/setups/${setup.id}/scenes`} className={`flex items-center gap-1.5 rounded-full bg-black px-4 py-2 text-[14px] font-semibold text-white hover:bg-[#2B2E33] ${FOCUS}`}><Pencil size={15} /> Edit scenes</Link>
        </div>
      </div>
      {/* A setup is for going live: start straight from it (OBS and Streamlabs users press Go live from their scenes), or open the room first for guests. */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void start({ setupId: setup.id, name: setup.name, live: true })} disabled={!!busy}
          className={`flex items-center gap-2 rounded-full border-2 border-black bg-[#C7F000] px-5 py-2.5 text-[15px] font-semibold shadow-[0_4px_0_0_#000] transition-transform active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] disabled:opacity-60 ${FOCUS}`}>
          {busy === 'live' ? <Loader2 size={16} className="animate-spin" /> : <Radio size={16} />} Go live with this setup
        </button>
        <button type="button" onClick={() => void start({ setupId: setup.id, name: setup.name, live: false })} disabled={!!busy}
          className={`flex items-center gap-2 rounded-full border-[1.5px] border-black px-4 py-2.5 text-[15px] font-medium hover:bg-[#F6F7F8] disabled:opacity-60 ${FOCUS}`}>
          {busy === 'room' ? <Loader2 size={16} className="animate-spin" /> : <Users size={16} />} Open in studio
        </button>
        <span className="text-[13px] text-[#6B6F76]">{setup.destinations.length ? `Streams to ${setup.destinations.length} destination${setup.destinations.length === 1 ? '' : 's'}` : 'Add destinations below, or when you go live'}</span>
      </div>
      <div role="tablist" aria-label="Setup" className="mt-6 flex gap-1 border-b border-[#E3E5E8]">
        {(['scenes', 'brand', 'destinations'] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => go(m)} className={`-mb-px border-b-2 px-3 py-2.5 text-[15px] font-medium ${mode === m ? 'border-black' : 'border-transparent text-[#6B6F76] hover:text-black'} ${FOCUS}`}>
            {m === 'scenes' ? `Scenes (${setup.scenes.length})` : m === 'brand' ? 'Brand' : `Destinations (${setup.destinations.length})`}
          </button>
        ))}
      </div>
      <div className="mt-6">
        {mode === 'brand' ? <BrandPanel setup={setup} brands={brands} onBrands={onBrands} onSetup={onSaved} /> : mode === 'scenes' ? <ScenesOverview setup={setup} onSaved={onSaved} brand={brandOf(setup, brands)} /> : (
          <div className="max-w-[820px]">
            {confirmDel && (
              <div role="alertdialog" aria-label={`Delete ${setup.name}?`} className="mb-5 flex flex-wrap items-center gap-3 rounded-[16px] border-2 border-black p-4">
                <p className="text-[15px]">Delete <b>{setup.name}</b>? Its scenes and saved stream keys go with it.</p>
                <button type="button" onClick={() => void deleteSetup(setup.id).then(() => { go(null); onChanged(); })} className={`ml-auto rounded-full bg-[#C42A14] px-4 py-2 text-[14px] font-medium text-white ${FOCUS}`}>Delete</button>
                <button type="button" onClick={() => setConfirmDel(false)} className={`rounded-full border-[1.5px] border-black px-4 py-2 text-[14px] font-medium ${FOCUS}`}>Keep it</button>
              </div>
            )}
            {setup.destinations.length === 0 && <p className="mb-5 rounded-[14px] bg-[#FFF6E5] p-3 text-[14px] text-[#5C4100]">This setup doesn’t stream anywhere yet. Add a platform and its stream key, then pick this setup when you go live.</p>}
            <SetupEditor key={setup.id} initial={toDraft(setup)} isDefault={setup.isDefault} saving={saving} error={error} onSave={(d) => void save(d)}
              onDelete={() => setConfirmDel(true)} />
          </div>
        )}
      </div>
    </>
  );
}

export function SetupsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const { setups, failed, load, replace } = useSetups();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const selectedId = params.get('setup');
  const asked = params.get('mode');
  const mode: Mode = asked === 'destinations' || asked === 'brand' ? asked : 'scenes';
  const [brands, setBrands] = useState<Brand[]>([]);
  const [templates, setTemplates] = useState<UserTemplate[]>([]);
  useEffect(() => { void listBrands().then(setBrands); void listTemplates().then(setTemplates); }, []);
  const current = setups?.find((s) => s.id === selectedId) ?? null;
  const go = (id: string | null, m: Mode = 'scenes') => router.replace(id ? `/dashboard/setups?setup=${id}&mode=${m}` : '/dashboard/setups', { scroll: false });

  const act: CardActions = {
    open: (s) => go(s.id),
    rename: (s, name) => void renameSetup(s.id, name).then((x) => x && replace(x)),
    duplicate: (s) => void duplicateSetup(s.id).then(() => load()),
    makeDefault: (s) => void makeDefault(s.id).then(() => load()),
    remove: (s) => void deleteSetup(s.id).then(() => load()),
  };
  // One click: named after the template ("Gaming 2" if taken), straight into the scene editor; renamed there.
  const create = async (t: SceneTemplate | null) => {
    const base = t ? t.name : 'New setup';
    const taken = new Set((setups ?? []).map((x) => x.name.toLowerCase()));
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    setBusy(t ? t.id : 'blank'); setCreateError(null);
    const r = await createFromScenes(name, t ? t.scenes() : undefined);
    // A saved setup template brings its brand along, if that brand still exists.
    if (r.setup && t?.mine?.brandId && brands.some((b) => b.id === t.mine!.brandId)) await setSetupBrand(r.setup.id, t.mine.brandId);
    if (!r.setup) { setBusy(null); setCreateError(r.error ?? 'Could not create the setup.'); return; }
    router.push(`/dashboard/setups/${r.setup.id}/scenes`);
  };

  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="setups" />
      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        {!current && (
          <div className="flex flex-wrap items-end gap-4">
            <div className="mr-auto">
              <h1 className="font-tape-display text-[clamp(2.2rem,4.4vw,3.6rem)] font-medium leading-[1] tracking-[-0.03em]">Setups</h1>
              <p className="mt-2 max-w-[60ch] text-[16px] text-[#4A4E55]">Everything a show needs, saved once: its scenes, look and where it streams. Pick one when you go live.</p>
            </div>
            <button type="button" onClick={() => setCreating(true)} className={`flex items-center gap-1.5 rounded-full bg-[#C7F000] px-5 py-2.5 text-[15px] font-semibold hover:brightness-95 ${FOCUS}`}><Plus size={17} /> New setup</button>
          </div>
        )}
        {failed && <p role="alert" className="mt-8 rounded-[16px] bg-[#FFF1EE] p-4 text-[15px] text-[#C42A14]">Your setups didn’t load. Reload the page to try again.</p>}
        {!setups && !failed && <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading your setups">{[0, 1, 2].map((i) => <div key={i} className="h-[300px] animate-pulse rounded-[18px] bg-[#F6F7F8]" />)}</div>}
        {setups && !current && <SetupGallery setups={setups} act={act} onNew={() => setCreating(true)} brands={brands} />}
        {setups && current && <Detail setup={current} mode={mode} go={(m) => (m ? go(current.id, m) : go(null))} onSaved={replace} onChanged={() => void load()} brands={brands} onBrands={setBrands} onTemplate={(x) => setTemplates((l) => [x, ...l])} />}
      </main>
      <NewSetupDialog open={creating} onClose={() => setCreating(false)} onCreate={(t) => void create(t)} busy={busy} error={createError} mine={templates.filter((x) => x.kind === 'setup').map(asSceneTemplate)} />
    </div>
  );
}
