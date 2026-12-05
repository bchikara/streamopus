'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Loader2, X } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import type { Brand } from '@/lib/stage/brand';
import type { Scene } from '@/lib/stage/scene';
import { SHOW_PACKS, packBrand, packHero } from '@/lib/packs';
import { carriedWords, restyle, updatedWords, type LookChange, type LookInfo } from '@/lib/packs/look';
import { builtAt, builtEntries } from '@/lib/packs/built';
import type { PackVersion } from '@/lib/packs/imported';
import { Swatches } from './YourPacks';
import type { LookIntent } from '../lookApi';
import { OVERLAY_SLOTS, type PackSlot, type ShowPack } from '@/lib/packs/types';
import { BTN_PRIMARY, BTN_SECONDARY, CARD_PICK, DIALOG, FOCUS } from '../../ui';

/**
 * Change a setup's pack, or update it to the pack's newer version.
 * Pattern: Google Slides' "change theme" (the theme is swapped, the slides
 * keep their words) with a review step before anything is saved, as Figma
 * does for library updates: the right column says exactly what changes,
 * what is kept and what is not touched. Nothing is written until Apply,
 * and Apply sends only the choice: the server builds the scenes itself.
 */

const TILES: StageTile[] = [{ key: 'h', name: 'You', stream: null, cameraOn: false, host: true }, { key: 'g', name: 'Guest', stream: null, cameraOn: false }];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Summary({ change, pack, palette, update }: { change: LookChange; pack: ShowPack; palette: string; update: boolean }) {
  const s = change.summary;
  const pal = pack.palettes.find((p) => p.id === palette)?.name;
  return (
    <ul aria-label="What changes" className="space-y-2 text-[14px]">
      {s.restyled.length > 0 && <li><b>Restyles {plural(s.restyled.length, 'scene')}:</b> {s.restyled.join(', ')}</li>}
      {s.added.length > 0 && <li><b>Adds:</b> {s.added.join(', ')}</li>}
      {(s.ownLayers > 0 || s.keptEdited > 0) && <li><b>Keeps</b> {[s.ownLayers ? `${plural(s.ownLayers, 'layer')} of your own` : '', s.keptEdited ? `${plural(s.keptEdited, 'layer')} you moved` : ''].filter(Boolean).join(' and ')}, as they are.</li>}
      {s.replacedEdited > 0 && <li><b>Replaces</b> {plural(s.replacedEdited, 'pack layer')} you moved with {pack.name}&apos;s own.</li>}
      {s.untouched.length > 0 && <li><b>Not touched:</b> {s.untouched.join(', ')}</li>}
      <li>{update ? 'Your colours, fonts, logo and words stay.' : `Colours and fonts become ${pack.name}${pal ? ` ${pal}` : ''}. Your logo, handles and words stay.`}</li>
    </ul>
  );
}

function Review({ pack, mode, scenes, brand, info, busy, onBack, onApply }: { pack: ShowPack; mode: 'change' | 'update'; scenes: Scene[]; brand: Brand | null; info: LookInfo; busy: boolean; onBack?: () => void; onApply: (i: LookIntent) => void }) {
  const samePack = info.pack?.id === pack.id;
  const [palette, setPalette] = useState((samePack ? info.palette : null) ?? pack.palettes[0]?.id ?? '');
  // A change of pack carries only the words the creator typed (the server does the same, utils/packRestyle.ts).
  // An update keeps only the words the creator typed over the version they have (a built pack's new version may change its words).
  const values = useMemo(() => (mode === 'change' ? carriedWords(info.pack, pack, scenes) : updatedWords(builtAt(pack.id, info.version) ?? pack, pack, scenes)), [mode, info.pack, info.version, pack, scenes]);
  const change = useMemo(() => restyle(scenes, brand, pack, { palette, values }, mode), [scenes, brand, pack, palette, values, mode]);
  const restyled = change.scenes.filter((s) => s.pack?.id === pack.id);
  const hero = restyled.find((s) => s.pack?.slot === 'startingSoon') ?? restyled[0];
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div>
        {onBack && <button type="button" onClick={onBack} className={`mb-3 inline-flex items-center gap-1.5 text-[14px] font-semibold ${FOCUS}`}><ArrowLeft size={15} aria-hidden /> All packs</button>}
        {hero && <div className="overflow-hidden rounded-[16px] border-2 border-black"><SceneRenderer tiles={TILES} scene={hero} scenes={change.scenes} mode="edit" asset={assetUrl} brand={change.brand} transparent={OVERLAY_SLOTS.includes(hero.pack!.slot as PackSlot)} /></div>}
        <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5" aria-label="Scenes after the change">
          {restyled.map((s) => <li key={s.id} className="overflow-hidden rounded-[8px] border border-[#E3E5E8]" title={s.name}><SceneRenderer tiles={TILES} scene={s} mode="edit" asset={assetUrl} brand={change.brand} /></li>)}
        </ul>
      </div>
      <div className="space-y-4">
        <h3 className="font-tape-display text-[26px] font-medium leading-tight">{mode === 'update' ? `Update ${pack.name} to ${pack.version}` : `Restyle with ${pack.name}`}</h3>
        {mode === 'change' && pack.palettes.length > 0 && (
          <div role="radiogroup" aria-label="Colours" className="flex flex-wrap gap-1.5">
            {pack.palettes.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={palette === p.id} onClick={() => setPalette(p.id)} className={`rounded-full border-[1.5px] border-black px-3 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`}>{p.name}</button>
            ))}
          </div>
        )}
        <Summary change={change} pack={pack} palette={palette} update={mode === 'update'} />
        <button type="button" disabled={busy} onClick={() => onApply({ mode, packId: pack.id, version: pack.version, ...(mode === 'change' && palette ? { palette } : {}) })} className={`${BTN_PRIMARY} w-full`}>{busy ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Applying</> : mode === 'update' ? `Update to ${pack.version}` : `Apply ${pack.name}`}</button>
        <p className="text-[12px] leading-relaxed text-[#6B6F76]">{pack.legal}</p>
      </div>
    </div>
  );
}

interface GridItem { pack: ShowPack; version?: PackVersion }

/**
 * One row of packs. Cue's and builder packs show their own Starting soon; an
 * imported pack shows its colours (its screens run code, so the sandboxed
 * frame runs only once picked, in the review).
 */
function PackGrid({ label, items, inUse, onPick }: { label: string; items: GridItem[]; inUse?: string; onPick: (p: ShowPack) => void }) {
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label={label}>
      {items.map(({ pack: p, version }) => (
        <li key={p.id}>
          <button type="button" onClick={() => onPick(p)} className={`flex w-full flex-col text-left ${CARD_PICK}`} data-change-pack={p.id}>
            {p.imported && version ? <Swatches v={version} /> : <span className="pointer-events-none block overflow-hidden rounded-[12px]" aria-hidden><SceneRenderer tiles={TILES} scene={packHero(p)} mode="edit" asset={assetUrl} brand={packBrand(p)} /></span>}
            <span className="mt-3 flex flex-wrap items-center gap-2 px-1.5">
              <span className="font-tape-display text-[20px] font-medium leading-tight">{p.name}</span>
              {version && <span className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[11px] font-semibold">Private</span>}
              {inUse === p.id && <span className="rounded-full bg-[#C7F000] px-2 py-0.5 text-[11px] font-semibold">In use</span>}
            </span>
            <span className="mt-1 block px-1.5 pb-1 text-[14px] text-[#4A4E55]">{p.imported ? 'Imported, runs isolated' : p.mood}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function ChangePackDialog({ open, mode, scenes, brand, info, busy, error, onClose, onApply }: { open: boolean; mode: 'change' | 'update'; scenes: Scene[]; brand: Brand | null; info: LookInfo; busy: boolean; error: string | null; onClose: () => void; onApply: (i: LookIntent) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [pick, setPick] = useState<ShowPack | null>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); if (!open) setPick(null); }, [open]);
  const shown = mode === 'update' ? info.pack ?? null : pick;
  // The workspace's own packs, made in the builder or imported (Google Slides' "Imported themes" beside its own).
  const yours: GridItem[] = open ? builtEntries().filter((e) => e.status === 'active').map((e) => ({ pack: e.pack, version: e.versions.find((v) => v.id === e.versionId) })) : [];
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-labelledby="change-pack-title" className={`m-auto w-[min(1040px,calc(100vw-32px))] p-0 text-black backdrop:bg-black/30 ${DIALOG}`}>
      <div className="flex items-start gap-3 px-6 pb-2 pt-5">
        <div>
          <h2 id="change-pack-title" className="font-tape-display text-[30px] font-medium leading-tight">{mode === 'update' ? 'Pack update' : 'Change pack'}</h2>
          <p className="mt-1 text-[15px] text-[#4A4E55]">{mode === 'update' ? 'Layers you moved or deleted stay as you left them.' : 'Pack scenes and their art are restyled. Your own scenes and layers stay.'}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className={`ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={18} aria-hidden /></button>
      </div>
      {error && <p role="alert" className="mx-6 mt-2 rounded-[12px] bg-[#FFF1EE] px-3 py-2 text-[14px] text-[#7A1A0B]">{error}</p>}
      <div className="max-h-[72vh] overflow-y-auto px-6 pb-6 pt-3">
        {open && shown && <Review key={shown.id} pack={shown} mode={mode} scenes={scenes} brand={brand} info={info} busy={busy} onBack={mode === 'change' ? () => setPick(null) : undefined} onApply={onApply} />}
        {open && !shown && <PackGrid label="Show packs" items={SHOW_PACKS.map((p) => ({ pack: p }))} inUse={info.pack?.id} onPick={setPick} />}
        {open && !shown && yours.length > 0 && (
          <>
            <h3 className="mb-3 mt-6 text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]">Yours, private to this workspace</h3>
            <PackGrid label="Your packs" items={yours} inUse={info.pack?.id} onPick={setPick} />
          </>
        )}
        {open && !shown && <button type="button" onClick={onClose} className={`${BTN_SECONDARY} mt-5`}>Cancel</button>}
      </div>
    </dialog>
  );
}
