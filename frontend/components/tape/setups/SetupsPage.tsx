'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Check, Copy, LayoutTemplate, Loader2, Pencil, Plus, Radio, Star, Users } from 'lucide-react';
import Link from 'next/link';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { NewSetupDialog } from './NewSetupDialog';
import { setupFromImported, type PackVersion } from '@/lib/packs/imported';
import { packById, packScenes } from '@/lib/packs';
import { saveLook, type LookIntent } from './lookApi';
import { blankScenes } from '@/lib/packs/builder';
import type { PackChoice, ShowPack } from '@/lib/packs/types';
import { ScenesOverview } from './ScenesOverview';
import { SetupEditor } from './SetupEditor';
import { SetupGallery, usedText, type CardActions } from './SetupGallery';
import { asSceneTemplate, listTemplates, saveTemplate, setSetupBrand, type UserTemplate, brandOf, listBrands, createFromScenes, deleteSetup, duplicateSetup, makeDefault, renameSetup, saveSetup, toDraft, type Setup, type SetupDraft } from './api';
import { SCENE_TEMPLATES, type SceneTemplate } from './scenes/templates';
import { EmptyState } from '../states/EmptyState';
import { useOnboarding } from '@/lib/onboarding/useOnboarding';
import { defaultsFor } from '@/lib/onboarding/defaults';
import { VersionHistory } from '../versions/VersionHistory';
import { BrandPanel } from './BrandPanel';
import { LookPanel } from './LookPanel';
import { OverlayLinkPanel } from './OverlayLinkPanel';
import { useStartLive } from '../golive/useStartLive';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui';
import { rovingKeyDown } from '@/lib/a11y/roving';
import type { Brand } from '@/lib/stage/brand';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { CardsSkeleton } from '../states/Skeleton';
import { StaleNote } from '../states/DataView';

/**
 * Setups: reusable go-live kits, like OBS scene collections and profiles
 * (docs/APP_STRUCTURE_RESEARCH.md, docs/setups). The page is a gallery of
 * setups; one setup opens to its scenes and destinations. New setups start
 * from a show type, and stream keys can come later.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
type Mode = 'scenes' | 'look' | 'destinations' | 'brand' | 'overlay' | 'history';

/** Loading, failure, Try again and refresh-on-reconnect from lib/net/useApiData (components/tape/states). */
function useSetups() {
  const q = useApiData<Setup[]>('setups', () => getData('/api/setups', (b) => (Array.isArray(b.setups) ? (b.setups as Setup[]) : undefined)));
  const set = q.setData;
  const replace = useCallback((s: Setup) => set((cur) => (cur ?? []).map((x) => (x.id === s.id ? s : x))), [set]);
  return { setups: q.data ?? null, q, load: q.retry, replace };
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
      <button type="button" onClick={() => go(null)} className={`mt-6 flex items-center gap-1.5 rounded-full text-[14px] text-[#4A4E55] hover:text-black ${FOCUS}`}><ArrowLeft size={16} aria-hidden /> All setups</button>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="font-tape-display text-[clamp(1.8rem,3vw,2.6rem)] font-medium leading-tight tracking-[-0.02em]">{setup.name}</h1>
        {setup.isDefault && <span className="rounded-full bg-[#C7F000] px-2.5 py-0.5 text-[12px] font-semibold">Default</span>}
        <span className="text-[14px] text-[#6B6F76]">{setup.quality} · {usedText(setup.lastUsedAt)}</span>
        <div className="ml-auto flex gap-2">
          {!setup.isDefault && <button type="button" onClick={() => void makeDefault(setup.id).then(onChanged)} className={BTN_SECONDARY}><Star size={15} aria-hidden /> Make default</button>}
          <button type="button" disabled={templated === 'saving'} onClick={() => void saveAsTemplate()} title="Save these scenes and this brand as a template for new setups (stream keys are not included)"
            className={BTN_SECONDARY}>
            {templated === 'saved' ? <Check size={15} aria-hidden /> : <LayoutTemplate size={15} aria-hidden />}<span aria-live="polite">{templated === 'saved' ? 'Saved as template' : templated === 'error' ? 'Could not save. Retry' : 'Save as template'}</span>
          </button>
          <button type="button" onClick={() => void duplicateSetup(setup.id).then(onChanged)} className={BTN_SECONDARY}><Copy size={15} aria-hidden /> Duplicate</button>
          <Link href={`/dashboard/setups/${setup.id}/scenes`} className={BTN_SECONDARY}><Pencil size={15} aria-hidden /> Edit scenes</Link>
        </div>
      </div>
      {/* A setup is for going live: start straight from it (OBS and Streamlabs users press Go live from their scenes), or open the room first for guests. */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void start({ setupId: setup.id, name: setup.name, live: true })} disabled={!!busy}
          className={BTN_PRIMARY}>
          {busy === 'live' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Radio size={16} aria-hidden />} Go live with this setup
        </button>
        <button type="button" onClick={() => void start({ setupId: setup.id, name: setup.name, live: false })} disabled={!!busy}
          className={BTN_SECONDARY}>
          {busy === 'room' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Users size={16} aria-hidden />} Open in studio
        </button>
        <span className="text-[13px] text-[#6B6F76]">{setup.destinations.length ? `Streams to ${setup.destinations.length} destination${setup.destinations.length === 1 ? '' : 's'}` : 'Add destinations below, or when you go live'}</span>
      </div>
      <div role="tablist" aria-label="Setup" onKeyDown={(e) => rovingKeyDown(e, '[role="tab"]', { activate: true })} className="mt-6 flex gap-1 border-b border-[#E3E5E8]">
        {(['scenes', 'look', 'brand', 'destinations', 'overlay', 'history'] as const).map((m) => (
          <button key={m} type="button" role="tab" id={`setup-tab-${m}`} aria-controls="setup-panel" aria-selected={mode === m} tabIndex={mode === m ? 0 : -1} onClick={() => go(m)} className={`-mb-px border-b-2 px-3 py-2.5 text-[15px] font-medium ${mode === m ? 'border-black' : 'border-transparent text-[#6B6F76] hover:text-black'} ${FOCUS}`}>
            {m === 'scenes' ? `Scenes (${setup.scenes.length})` : m === 'look' ? 'Look' : m === 'brand' ? 'Brand' : m === 'overlay' ? 'Overlay link' : m === 'history' ? 'History' : `Destinations (${setup.destinations.length})`}
          </button>
        ))}
      </div>
      <div id="setup-panel" role="tabpanel" aria-labelledby={`setup-tab-${mode}`} className="mt-6">
        {mode === 'history' ? <div className="max-w-[720px]"><VersionHistory kind="setup" id={setup.id} refreshKey={`${setup.scenesRev}:${setup.name}:${setup.brandId}:${setup.quality}`} onRestored={onChanged} /></div> : mode === 'overlay' ? <OverlayLinkPanel setupId={setup.id} /> : mode === 'look' ? <LookPanel setup={setup} brands={brands} onBrands={onBrands} onSetup={onSaved} /> : mode === 'brand' ? <BrandPanel setup={setup} brands={brands} onBrands={onBrands} onSetup={onSaved} /> : mode === 'scenes' ? <ScenesOverview setup={setup} onSaved={onSaved} brand={brandOf(setup, brands)} /> : (
          <div className="max-w-[820px]">
            {confirmDel && (
              <div role="alertdialog" aria-label={`Delete ${setup.name}?`} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setConfirmDel(false); } }} className="mb-5 flex flex-wrap items-center gap-3 rounded-[16px] border-2 border-black p-4">
                <p className="text-[15px]">Delete <b>{setup.name}</b>? Its scenes and saved stream keys go with it.</p>
                <button type="button" onClick={() => void deleteSetup(setup.id).then(() => { go(null); onChanged(); })} className={`ml-auto rounded-full bg-[#C42A14] px-4 py-2 text-[14px] font-medium text-white ${FOCUS}`}>Delete</button>
                <button type="button" autoFocus onClick={() => setConfirmDel(false)} className={`rounded-full border-[1.5px] border-black px-4 py-2 text-[14px] font-medium ${FOCUS}`}>Keep</button>
              </div>
            )}
            {setup.destinations.length === 0 && <p className="mb-5 rounded-[14px] bg-[#FFF6E5] p-3 text-[14px] text-[#5C4100]">This setup doesn’t stream anywhere yet. Add a platform, sign in or paste its stream key, then pick this setup when you go live.</p>}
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
  const { setups, q, load, replace } = useSetups();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const selectedId = params.get('setup');
  const asked = params.get('mode');
  const mode: Mode = asked === 'destinations' || asked === 'brand' || asked === 'overlay' || asked === 'look' || asked === 'history' ? asked : 'scenes';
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
  const uniqueName = (base: string) => {
    const taken = new Set((setups ?? []).map((x) => x.name.toLowerCase()));
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    return name;
  };
  // One click: named after the template ("Gaming 2" if taken), straight into the scene editor; renamed there.
  const create = async (t: SceneTemplate | null) => {
    const name = uniqueName(t ? t.name : 'New setup');
    setBusy(t ? t.id : 'blank'); setCreateError(null);
    const r = await createFromScenes(name, t ? t.scenes() : undefined);
    // A saved setup template brings its brand along, if that brand still exists.
    if (r.setup && t?.mine?.brandId && brands.some((b) => b.id === t.mine!.brandId)) await setSetupBrand(r.setup.id, t.mine.brandId);
    if (!r.setup) { setBusy(null); setCreateError(r.error ?? 'Could not create the setup.'); return; }
    router.push(`/dashboard/setups/${r.setup.id}/scenes`);
  };

  // A show pack: its brand kit first, then the setup with the pack's scenes drawn in that brand (docs/THEME_PACKS.md).
  // The kit is made by the server's look code (PUT /api/setups/:id/look), never by POST /api/brands: only the
  // server makes pack kits, so they stay tagged and a later Look tune keeps the creator's choices.
  const packKit = async (setup: Setup, pack: ShowPack, extra: Omit<LookIntent, 'mode' | 'packId'> = {}) => {
    const r = await saveLook(setup.id, { mode: 'tune', packId: pack.id, version: pack.version, ...extra }, setup.scenesRev ?? 0);
    if (r.brand) setBrands((l) => [...l, r.brand!]);
    return r;
  };
  const choiceIntent = (c: PackChoice): Omit<LookIntent, 'mode' | 'packId'> => ({
    ...(c.palette ? { palette: c.palette } : {}), ...(c.logo ? { logo: c.logo } : {}), ...(c.brandName?.trim() ? { brandName: c.brandName.trim() } : {}),
  });

  const createFromPack = async (pack: ShowPack, choice: PackChoice) => {
    setBusy(pack.id); setCreateError(null);
    const r = await createFromScenes(uniqueName(pack.name), packScenes(pack, choice));
    if (!r.setup) { setBusy(null); setCreateError(r.error ?? 'Could not use this pack.'); return; }
    await packKit(r.setup, pack, choiceIntent(choice));
    router.push(`/dashboard/setups/${r.setup.id}/scenes`);
  };

  /** Theme builder: a setup to design the pack in (from a pack, or five blank screens), opened with "Save as pack" as the main action. */
  const makeOwn = async (base: ShowPack | null) => {
    const name = uniqueName(base ? `My ${base.name}` : 'My show pack');
    setBusy(base ? `make-${base.id}` : 'make-blank'); setCreateError(null);
    const r = await createFromScenes(name, base ? packScenes(base) : blankScenes());
    if (!r.setup) { setBusy(null); setCreateError(r.error ?? 'Could not start the pack.'); return; }
    if (base) await packKit(r.setup, base);
    router.push(`/dashboard/setups/${r.setup.id}/scenes?build=1`);
  };

  /** An imported pack (docs/THEME_PACKS.md 7.5 and 15): the server makes the kit and one tagged scene per screen, each a sandboxed theme layer. */
  const createFromImported = async (v: PackVersion, palette: string) => {
    setBusy(v.id); setCreateError(null);
    const r = await setupFromImported<Setup, Brand>(v.id, palette, uniqueName(v.manifest.name));
    if (!r.setup) { setBusy(null); setCreateError(r.error ?? 'Could not use this pack.'); return; }
    if (r.brand) setBrands((l) => [...l, r.brand!]);
    router.push(`/dashboard/setups/${(r.setup as Setup).id}/scenes`);
  };

  /** A code-free look pack: its base pack with the look's palette and words, then its own colours and fonts (the Look tab's tune, built by the server). */
  const createFromLook = async (v: PackVersion, choice: PackChoice) => {
    const look = v.manifest.look;
    const base = packById(look?.base);
    if (!look || !base) { setCreateError('This look is made from a show pack Cue no longer offers.'); return; }
    setBusy(v.id); setCreateError(null);
    const r = await createFromScenes(uniqueName(v.manifest.name), packScenes(base, choice));
    if (!r.setup) { setBusy(null); setCreateError(r.error ?? 'Could not use this look.'); return; }
    // The look's own colours and fonts go with its palette; another palette picked in the preview takes the pack's.
    const own = choice.palette === look.palette;
    await packKit(r.setup, base, { ...choiceIntent(choice), ...(own && Object.keys(look.colors).length ? { colors: look.colors } : {}), ...(own ? { fonts: look.fonts } : {}) });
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
            <Link href="/dashboard/templates" className={BTN_SECONDARY}><LayoutTemplate size={16} aria-hidden /> Templates</Link>
            <button type="button" onClick={() => setCreating(true)} className={BTN_PRIMARY}><Plus size={17} aria-hidden /> New setup</button>
          </div>
        )}
        {!setups && q.error && <LoadFailed className="mt-8" error={q.error} what="your setups" onRetry={load} />}
        {!setups && !q.error && <CardsSkeleton className="mt-10" label="Loading your setups" />}
        {setups && q.error && q.error.kind !== 'offline' && <div className="mt-6"><StaleNote what="your setups" onRetry={load} busy={q.busy} /></div>}
        {setups && !current && (setups.length === 0 ? <NoSetups onCreate={(t) => void create(t)} onPick={() => setCreating(true)} busy={busy} error={createError} /> : <SetupGallery setups={setups} act={act} onNew={() => setCreating(true)} brands={brands} />)}
        {setups && current && <Detail setup={current} mode={mode} go={(m) => (m ? go(current.id, m) : go(null))} onSaved={replace} onChanged={() => void load()} brands={brands} onBrands={setBrands} onTemplate={(x) => setTemplates((l) => [x, ...l])} />}
      </main>
      <NewSetupDialog open={creating} onClose={() => setCreating(false)} onCreate={(t) => void create(t)} onPack={(p, c) => void createFromPack(p, c)} onImported={(v, palette) => void createFromImported(v, palette)} onLook={(v, c) => void createFromLook(v, c)} onMake={(base) => void makeOwn(base)} busy={busy} error={createError} mine={templates.filter((x) => x.kind === 'setup').map(asSceneTemplate)} />
    </div>
  );
}

/**
 * No setups yet: one action. When the start answers point at a template (a
 * podcast gets "Video podcast"), the button makes that one in a click;
 * otherwise it opens the template picker.
 */
function NoSetups({ onCreate, onPick, busy, error }: { onCreate: (t: SceneTemplate) => void; onPick: () => void; busy: string | null; error: string | null }) {
  const ob = useOnboarding();
  const id = defaultsFor(ob.data?.answers).setupTemplate;
  const t = id ? SCENE_TEMPLATES.find((x) => x.id === id) : undefined;
  const action = t
    ? <button type="button" disabled={!!busy} onClick={() => onCreate(t)} className={BTN_PRIMARY}>{busy === t.id ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Plus size={17} aria-hidden />} Start with {t.name}</button>
    : <button type="button" onClick={onPick} className={BTN_PRIMARY}><Plus size={17} aria-hidden /> Start a setup</button>;
  return (
    <div className="mt-8">
      {error && <p role="alert" className="mb-4 text-[15px] text-[#7A1A0B]">{error}</p>}
      <EmptyState icon={<LayoutTemplate size={20} />} title="No setups yet." body="A setup keeps a show's scenes, look and stream keys, ready every time you go live." action={action} />
    </div>
  );
}
