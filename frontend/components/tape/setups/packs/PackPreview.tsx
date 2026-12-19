'use client';

import { useMemo, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import { packBrand, packScenes } from '@/lib/packs';
import { OVERLAY_SLOTS, PACK_SLOTS, SLOT_LABEL, type PackChoice, type ShowPack } from '@/lib/packs/types';
import { lookPreviewBrand } from '@/lib/packs/lookFile';
import type { Brand, ColorToken } from '@/lib/stage/brand';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, INPUT } from '../../ui';
import { isPlaceholderHandle, PLACEHOLDER_HANDLE } from '@/lib/stage/placeholderHandle';

/**
 * One pack up close before it is used. Pattern: Keynote's and Google
 * Slides' theme chooser (a big live preview, colour variants as swatches
 * beside it, the content keeps its words) and Streamlabs' theme page (every
 * screen of the theme shown before Install). Picking a scene below switches
 * the big preview with the pack's own stinger, so the transition is seen
 * too. The words a creator usually changes sit here; everything else is
 * edited later in the scene editor and the Brand tab.
 */

/** Stands in for the creator's game under overlay scenes (the owner's pack tool previews over a gameplay frame). */
function SampleGame({ label }: { label: boolean }) {
  return (
    <span aria-hidden className="absolute inset-0 grid place-items-center" style={{ background: 'linear-gradient(180deg, #3E5C76 0%, #9DB4C0 48%, #6B705C 49%, #3F4238 100%)' }}>
      {label && <span className="rounded-full bg-black/55 px-3 py-1 text-[13px] font-medium text-white">Your game or screen shows here</span>}
    </span>
  );
}

const TILES: StageTile[] = [{ key: 'h', name: 'You', stream: null, cameraOn: false, host: true }, { key: 'g', name: 'Guest', stream: null, cameraOn: false }];

/** A look pack's choices (lib/packs/lookFile.ts) shown on top of its base pack: palette, words, the creator's own colours and fonts. */
export interface LookStart { name: string; palette: string; values: Record<string, string>; colors: Partial<Record<ColorToken, string>>; fonts: Partial<Brand['fonts']> }

export function PackPreview({ pack, onBack, onUse, busy, look }: { pack: ShowPack; onBack: () => void; onUse: (choice: PackChoice) => void; busy: boolean; look?: LookStart }) {
  const [palette, setPalette] = useState(look?.palette || pack.palettes[0]?.id || '');
  // The stand-in handle is a hint, not a value: the field starts empty and an empty handle is left off the stream (lib/stage/placeholderHandle.ts).
  const [handle, setHandle] = useState(() => { const v = look?.values.channel ?? pack.fields.find((f) => f.key === 'channel')?.value ?? ''; return isPlaceholderHandle(v) ? '' : v; });
  const [slot, setSlot] = useState(0);
  const choice: PackChoice = useMemo(() => ({ palette, values: { ...(look?.values ?? {}), ...(handle ? { channel: handle } : {}) } }), [palette, handle, look]);
  // The look's own colours apply only while its own palette is picked; another palette shows that palette.
  const brand = useMemo(() => (look && palette === look.palette ? lookPreviewBrand(pack, look) : packBrand(pack, choice)), [pack, choice, look, palette]);
  const scenes = useMemo(() => packScenes(pack, choice), [pack, choice]);
  // Stable ids per slot, so changing a word re-draws in place and only a slot change plays the stinger.
  const shown = useMemo(() => scenes.map((s, i) => ({ ...s, id: `pack-preview-${i}` })), [scenes]);
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div>
        <button type="button" onClick={onBack} className={`mb-3 inline-flex items-center gap-1.5 text-[14px] font-semibold ${FOCUS}`}><ArrowLeft size={15} aria-hidden /> All starting points</button>
        <div className="overflow-hidden rounded-[16px] border-2 border-black" aria-label={`${pack.name}: ${SLOT_LABEL[PACK_SLOTS[slot]]}`} role="img">
          <div className="relative">
            {OVERLAY_SLOTS.includes(PACK_SLOTS[slot]) && <SampleGame label />}
            <SceneRenderer tiles={TILES} scene={shown[slot]} scenes={shown} mode="live" asset={assetUrl} brand={brand} transparent={OVERLAY_SLOTS.includes(PACK_SLOTS[slot])} />
          </div>
        </div>
        <ul className="mt-3 grid grid-cols-5 gap-2" aria-label="Scenes in this pack">
          {shown.map((s, i) => (
            <li key={s.id}>
              <button type="button" aria-pressed={i === slot} onClick={() => setSlot(i)} className={`w-full rounded-[10px] border-2 p-0.5 text-left ${i === slot ? 'border-black' : 'border-transparent hover:border-[#C9CDD2]'} ${FOCUS}`}>
                <span className="pointer-events-none relative block overflow-hidden rounded-[7px]" aria-hidden>{OVERLAY_SLOTS.includes(PACK_SLOTS[i]) && <SampleGame label={false} />}<SceneRenderer tiles={TILES} scene={s} mode="live" asset={assetUrl} brand={brand} transparent={OVERLAY_SLOTS.includes(PACK_SLOTS[i])} /></span>
                <span className="mt-1 block truncate px-0.5 text-[12px] font-medium">{SLOT_LABEL[PACK_SLOTS[i]]}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-4">
        <div>
          <h3 className="font-tape-display text-[28px] font-medium leading-tight">{look?.name ?? pack.name}</h3>
          {look && <p className="mt-1 text-[13px] font-medium">Your look, made from {pack.name}. Private to this workspace.</p>}
          <p className="mt-1 text-[14px] text-[#4A4E55]">{pack.mood}</p>
          <p className="mt-1 text-[13px] text-[#6B6F76]">{pack.forWho} · five scenes, a stinger, lower thirds and moments in its style</p>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-semibold">Colours</legend>
          <div role="radiogroup" aria-label="Colours" className="flex flex-wrap gap-1.5">
            {pack.palettes.map((p) => {
              const c = { ...pack.brand.colors, ...p.colors };
              return (
                <button key={p.id} type="button" role="radio" aria-checked={palette === p.id} onClick={() => setPalette(p.id)} className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-3 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`}>
                  <span aria-hidden className="flex">{[c.accent, c.primary, c.background].map((x) => <span key={x} className="-ml-1 h-3.5 w-3.5 rounded-full ring-2 ring-white first:ml-0" style={{ background: x }} />)}</span>{p.name}
                </button>
              );
            })}
          </div>
        </fieldset>
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold">Your handle</span>
          <input value={handle} maxLength={40} placeholder={PLACEHOLDER_HANDLE} onChange={(e) => setHandle(e.target.value)} className={INPUT} />
        </label>
        <p className="-mt-2 text-[12px] text-[#6B6F76]">Left empty, no handle shows on the stream. Add it any time in Look.</p>
        <p className="text-[13px] text-[#4A4E55]">Makes a new setup with these scenes and a {pack.name} brand kit. Change colours, fonts, logo and words any time after.</p>
        <button type="button" disabled={busy} onClick={() => onUse(choice)} className={`${BTN_PRIMARY} w-full`}>{busy ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Making your setup</> : <>Use {look?.name ?? pack.name}</>}</button>
        <button type="button" onClick={() => setSlot((slot + 1) % shown.length)} className={`${BTN_SECONDARY} w-full`}>Play the stinger</button>
        <p className="text-[12px] leading-relaxed text-[#6B6F76]">{pack.legal}</p>
      </div>
    </div>
  );
}
