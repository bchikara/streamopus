'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, Plus, X } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { SCENE_TEMPLATES, type SceneTemplate } from './scenes/templates';
import { CARD_NEW, CARD_PICK, DIALOG, FOCUS } from '../ui';
import { SHOW_PACKS, packBrand, packHero } from '@/lib/packs';
import { CATEGORY_LABEL, type PackCategory, type PackChoice, type ShowPack } from '@/lib/packs/types';
import { PackPreview, type LookStart } from './packs/PackPreview';
import { packById } from '@/lib/packs';
import { YourPacks } from './packs/YourPacks';
import { ImportedPreview } from './packs/ImportedPreview';
import type { PackVersion } from '@/lib/packs/imported';
import { builtPack } from '@/lib/packs/built';

/**
 * Start a setup: one click on a starting point creates it and opens the scene
 * editor (Confluence and Adobe Express galleries land straight in the editor;
 * Streamlabs themes install in one click into your scenes). No name to type
 * first: it is named after the template and renamed in the editor's title.
 * Stream keys come later, so nothing blocks starting.
 * Show packs come first (Streamlabs' theme library, Canva's styles): a
 * pack opens a preview of its whole scene run and colours before it is
 * used (docs/THEME_PACKS.md). With game and talk packs side by side, a row
 * of chips narrows them by show type (Streamlabs' and Canva's category
 * filters), and each card names who it is for.
 */

const FILTERS: Array<{ id: PackCategory | 'all'; label: string }> = [{ id: 'all', label: 'All' }, { id: 'gaming', label: CATEGORY_LABEL.gaming }, { id: 'talk', label: CATEGORY_LABEL.talk }];

function PackFilter({ value, onChange }: { value: PackCategory | 'all'; onChange: (v: PackCategory | 'all') => void }) {
  return (
    <div role="radiogroup" aria-label="Show type" className="flex flex-wrap gap-1.5">
      {FILTERS.map((f) => (
        <button key={f.id} type="button" role="radio" aria-checked={value === f.id} onClick={() => onChange(f.id)} className={`rounded-full border-[1.5px] border-black px-3 py-1 text-[13px] font-semibold aria-checked:bg-black aria-checked:text-white ${FOCUS}`}>{f.label}</button>
      ))}
    </div>
  );
}

function PackCard({ pack, onOpen, disabled }: { pack: ShowPack; onOpen: () => void; disabled: boolean }) {
  const hero = packHero(pack);
  return (
    <li>
      <button type="button" disabled={disabled} onClick={onOpen} className={`flex w-full flex-col text-left disabled:opacity-60 ${CARD_PICK}`}>
        <span className="pointer-events-none block overflow-hidden rounded-[12px]" aria-hidden><SceneRenderer tiles={TILES} scene={hero} mode="edit" brand={packBrand(pack)} /></span>
        <span className="mt-3 flex items-center gap-2 px-1.5"><span className="font-tape-display text-[20px] font-medium leading-tight">{pack.name}</span><span className="rounded-full bg-black px-2 py-0.5 text-[11px] font-semibold text-white">Show pack</span></span>
        <span className="mt-1 block px-1.5 text-[14px] text-[#4A4E55]">{pack.mood}</span>
        <span className="mt-1 block px-1.5 text-[13px] text-[#6B6F76]">{pack.forWho}</span>
        <span className="mt-3 flex items-center gap-1.5 px-1.5 pb-1 text-[14px] font-semibold text-[#6B6F76]">Preview <ArrowRight size={15} aria-hidden /></span>
      </button>
    </li>
  );
}

/** A look pack opens its base pack's preview with the look's choices. */
function LookPreview({ version, onBack, onUse, busy }: { version: PackVersion; onBack: () => void; onUse: (c: PackChoice) => void; busy: boolean }) {
  const look = version.manifest.look;
  const base = packById(look?.base);
  if (!look || !base) return <p className="text-[14px] text-[#4A4E55]">This look is made from a show pack Cue no longer offers.</p>;
  const start: LookStart = { name: version.manifest.name, palette: look.palette, values: look.fields, colors: look.colors, fonts: look.fonts };
  return <PackPreview pack={base} look={start} onBack={onBack} onUse={onUse} busy={busy} />;
}

const TILES: StageTile[] = [{ key: 'h', name: 'You', stream: null, cameraOn: false, host: true }, { key: 'g', name: 'Guest', stream: null, cameraOn: false }];

export function NewSetupDialog({ open, onClose, onCreate, onPack, onImported, onLook, onMake, busy, error, mine = [] }: { open: boolean; onClose: () => void; onCreate: (t: SceneTemplate | null) => void; /** Make a setup from a show pack with the creator's choices. */ onPack?: (pack: ShowPack, choice: PackChoice) => void; /** Theme builder: a setup to design a pack in, from a starting point (docs/THEME_PACKS.md 13). */ onMake?: (base: ShowPack | null) => void; /** Make a setup from an imported pack (docs/THEME_PACKS.md 7.5). */ onImported?: (v: PackVersion, palette: string) => void; /** Make a setup from a code-free look pack: its base pack with the look's choices. */ onLook?: (v: PackVersion, choice: PackChoice) => void; busy: string | null; error: string | null; /** The user's own setup templates, listed first. */ mine?: SceneTemplate[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  const [hover, setHover] = useState<string | null>(null);
  const [pack, setPack] = useState<ShowPack | null>(null);
  const [imported, setMine2] = useState<PackVersion | null>(null);
  const [kind, setKind] = useState<PackCategory | 'all'>('all');
  useEffect(() => { if (!open) { setPack(null); setMine2(null); } }, [open]);
  const picked = pack || imported;
  // A pack made in the builder previews and is used exactly like Cue's own (lib/packs/built.ts).
  const built = imported?.manifest.build ? builtPack(imported) : null;
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-labelledby="new-setup-title" aria-describedby="new-setup-desc" className={`m-auto w-[min(1040px,calc(100vw-32px))] p-0 text-black backdrop:bg-black/30 ${DIALOG}`}>
      <div className="flex items-start gap-3 px-6 pb-2 pt-5">
        <div>
          <h2 id="new-setup-title" className="font-tape-display text-[30px] font-medium leading-tight">Start a setup</h2>
          <p id="new-setup-desc" className="mt-1 text-[15px] text-[#4A4E55]">Pick a starting point. It opens in the scene editor, where you can change everything. Name and stream keys come later.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className={`ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={18} aria-hidden /></button>
      </div>
      {error && <p role="alert" className="mx-6 mt-2 rounded-[12px] bg-[#FFF1EE] px-3 py-2 text-[14px] text-[#7A1A0B]">{error}</p>}
      <p role="status" className="sr-only">{busy ? 'Opening the editor' : ''}</p>
      <div className="max-h-[72vh] overflow-y-auto px-6 pb-6 pt-3">
        {open && pack && onPack && <PackPreview pack={pack} onBack={() => setPack(null)} onUse={(c) => onPack(pack, c)} busy={busy === pack.id} />}
        {open && imported && imported.manifest.look && onLook && <LookPreview version={imported} onBack={() => setMine2(null)} onUse={(c) => onLook(imported, c)} busy={busy === imported.id} />}
        {open && built && onPack && <PackPreview pack={built} onBack={() => setMine2(null)} onUse={(c) => onPack(built, c)} busy={busy === built.id} />}
        {open && imported && !imported.manifest.look && !imported.manifest.build && onImported && <ImportedPreview version={imported} onBack={() => setMine2(null)} onUse={(palette) => onImported(imported, palette)} busy={busy === imported.id} />}
        {open && !picked && onImported && <YourPacks open={open} busy={!!busy} onOpen={setMine2} onMake={onMake} />}
        {open && !picked && onPack && (
          <section aria-label="Show packs" className="mb-6">
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <h3 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]">Show packs</h3>
              <PackFilter value={kind} onChange={setKind} />
            </div>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{SHOW_PACKS.filter((p) => kind === 'all' || p.category === kind).map((p) => <PackCard key={p.id} pack={p} disabled={!!busy} onOpen={() => setPack(p)} />)}</ul>
            <h3 className="mb-2 mt-6 text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]">Show types</h3>
          </section>
        )}
        <ul className={`grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 ${picked ? 'hidden' : ''}`}>
          {[...mine, ...SCENE_TEMPLATES].map((t) => {
            const scenes = t.scenes();
            const working = busy === t.id;
            return (
              <li key={t.id}>
                <button type="button" disabled={!!busy} onClick={() => onCreate(t)} onMouseEnter={() => setHover(t.id)} onMouseLeave={() => setHover(null)}
                  data-selected={working || undefined} className={`flex w-full flex-col text-left disabled:opacity-60 ${CARD_PICK}`}>
                  <span className="pointer-events-none block overflow-hidden rounded-[12px]" aria-hidden><SceneRenderer tiles={TILES} scene={scenes[t.hero] ?? scenes[0]} mode="edit" /></span>
                  <span className="mt-3 flex items-center gap-2 px-1.5">
                    <span className="font-tape-display text-[20px] font-medium leading-tight">{t.name}</span>
                    {t.mine && <span className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[11px] font-semibold">Yours</span>}
                  </span>
                  <span className="mt-1 block px-1.5 text-[14px] text-[#4A4E55]">{scenes.map((s) => s.name).join(' · ')}</span>
                  <span className={`mt-3 flex items-center gap-1.5 px-1.5 pb-1 text-[14px] font-semibold ${working || hover === t.id ? 'text-black' : 'text-[#6B6F76]'}`}>
                    {working ? <><Loader2 size={15} className="animate-spin" aria-hidden /> Opening the editor</> : <>Use this <ArrowRight size={15} aria-hidden /></>}
                  </span>
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" disabled={!!busy} onClick={() => onCreate(null)} className={`flex h-full min-h-[220px] w-full flex-col items-center justify-center p-2 text-center disabled:opacity-60 ${CARD_NEW}`}>
              {busy === 'blank' ? <Loader2 className="animate-spin" size={22} aria-hidden /> : <Plus size={24} aria-hidden />}
              <span className="mt-2 font-tape-display text-[20px] font-medium">Blank</span>
              <span className="mt-1 text-[14px] text-[#4A4E55]">One scene with everyone on stage</span>
            </button>
          </li>
        </ul>
      </div>
    </dialog>
  );
}
