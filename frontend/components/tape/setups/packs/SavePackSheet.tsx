'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { api } from '@/lib/api';
import { assetUrl } from '@/lib/stage/assets';
import type { Brand } from '@/lib/stage/brand';
import type { Scene } from '@/lib/stage/scene';
import { packById } from '@/lib/packs';
import { builtEntries, builtEntry } from '@/lib/packs/built';
import { cleanPresets, defaultSlots, liveFields, startFrom, suggestedFields, type BuildBody, type FieldAsk } from '@/lib/packs/builder';
import { reloadWorkspacePacks } from '@/lib/packs/useWorkspacePacks';
import { SLOT_LABEL, type PackSlot } from '@/lib/packs/types';
import { BTN_PRIMARY, BTN_SECONDARY, DIALOG, FOCUS, INPUT, SEGMENT, SEGMENTED } from '../../ui';
import { ColourFonts, H, SlotRows, StingerPicker, StylePicker } from './SavePackParts';
import { FieldList, PaletteList, PresetLists, type EditPalette } from './SavePackLists';

/**
 * "Save as pack" (docs/THEME_PACKS.md 13). Pattern: Keynote's "Save Theme"
 * and Canva's "Publish as brand template": the theme is made in the normal
 * editor, then saved from it with only the pack-level choices left to make
 * (OWN3D's scene builder puts style, colours and transition beside a live
 * preview the same way). Everything is filled in from the setup and the pack
 * it came from, so the fast path is one press. Saving again from the same
 * setup offers the next version. The resolved state names the pack and
 * version; a refusal is one red line from the server.
 */

const TILES: StageTile[] = [{ key: 'h', name: 'You', stream: null, cameraOn: false, host: true }, { key: 'g', name: 'Guest', stream: null, cameraOn: false }];
type Done = { name: string; version: string };

async function saveBuiltPack(body: BuildBody): Promise<{ done?: Done; error?: string }> {
  const r = await api.post<{ version: { version: string; manifest: { name: string } } }>('/api/packs/build', body);
  const v = (r as unknown as { version?: { version: string; manifest: { name: string } } }).version;
  return r.success && v ? { done: { name: v.manifest.name, version: v.version } } : { error: r.message || 'Could not save the pack.' };
}

function useBuildForm(setupId: string, scenes: Scene[], brand: Brand) {
  const base = useMemo(() => packById(scenes.find((s) => s.pack)?.pack?.id ?? brand.pack), [scenes, brand.pack]);
  const mine = builtEntries('built').filter((e) => e.status === 'active');
  const firstTarget = builtEntry(base?.id)?.packId ?? mine.find((e) => e.sourceSetupId === setupId)?.packId ?? '';
  // The next version of a pack made here starts from that pack's own palettes, words, presets and stinger, not the base's.
  const from = mine.find((e) => e.packId === firstTarget)?.pack ?? base;
  const start = useMemo(() => startFrom(from, brand), [from, brand]);
  const [target, setTarget] = useState(firstTarget);
  const [name, setName] = useState(mine.find((e) => e.packId === firstTarget)?.pack.name ?? (base ? `My ${base.name}` : 'My show pack'));
  const [category, setCategory] = useState(start.category);
  const [style, setStyle] = useState(start.style);
  const [stinger, setStinger] = useState(start.stinger);
  const [slots, setSlots] = useState(() => defaultSlots(scenes));
  const [colors, setColors] = useState(brand.colors);
  const [fonts, setFonts] = useState(brand.fonts);
  const [palettes, setPalettes] = useState<EditPalette[]>(start.palettes);
  // The suggested words until the creator edits the list; after that the list is theirs.
  const [ownFields, setFields] = useState<FieldAsk[] | null>(null);
  const suggested = useMemo(() => suggestedFields(from, scenes, slots), [from, scenes, slots]);
  const fields = useMemo(() => liveFields(ownFields ?? suggested, scenes, slots), [ownFields, suggested, scenes, slots]);
  const [presets, setPresets] = useState(start.presets);
  const pickTarget = (id: string) => { setTarget(id); const p = mine.find((x) => x.packId === id); if (p) setName(p.pack.name); };
  const body = (): BuildBody => ({
    setupId, ...(target ? { packId: target } : {}), name, mood: start.mood, category, base: base?.id ?? '', style, stinger, slots, colors, fonts,
    palettes: palettes.filter((p) => p.name.trim()), fields, presets: cleanPresets(presets),
  });
  return { mine, start, target, pickTarget, name, setName, category, setCategory, style, setStyle, stinger, setStinger, slots, setSlots, colors, setColors, fonts, setFonts, palettes, setPalettes, fields, setFields, presets, setPresets, body, isNext: Boolean(mine.find((e) => e.packId === target)) };
}
type Form = ReturnType<typeof useBuildForm>;

function Settings({ f, scenes, shown, onShow }: { f: Form; scenes: Scene[]; shown: PackSlot; onShow: (s: PackSlot) => void }) {
  return (
    <div className="space-y-5">
      {f.mine.length > 0 && (
        <label className="block text-[13px] text-[#4A4E55]">Save as
          <select value={f.target} onChange={(e) => f.pickTarget(e.target.value)} className={`${INPUT} mt-1`}>
            <option value="">A new pack</option>
            {f.mine.map((e) => <option key={e.packId} value={e.packId}>Next version of {e.pack.name} (now {e.pack.version})</option>)}
          </select>
        </label>
      )}
      <label className="block text-[13px] text-[#4A4E55]">Pack name
        <input value={f.name} maxLength={60} onChange={(e) => f.setName(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <div role="radiogroup" aria-label="Made for" className={`${SEGMENTED} w-fit`}>
        {(['gaming', 'talk'] as const).map((c) => <button key={c} type="button" role="radio" aria-checked={f.category === c} onClick={() => f.setCategory(c)} className={SEGMENT}>{c === 'gaming' ? 'Gaming' : 'Talk and podcasts'}</button>)}
      </div>
      <SlotRows scenes={scenes} slots={f.slots} shown={shown} onSlot={(slot, id) => f.setSlots({ ...f.slots, [slot]: id })} onShow={onShow} />
      <StingerPicker value={f.stinger} onChange={f.setStinger} />
      <StylePicker value={f.style} onChange={f.setStyle} />
      <ColourFonts colors={f.colors} fonts={f.fonts} onColors={f.setColors} onFonts={f.setFonts} />
      <PaletteList palettes={f.palettes} base={f.colors} onChange={f.setPalettes} />
      <FieldList fields={f.fields} scenes={scenes} slots={f.slots} onChange={f.setFields} />
      <PresetLists presets={f.presets} onChange={f.setPresets} />
    </div>
  );
}

function Saved({ done, onClose }: { done: Done; onClose: () => void }) {
  return (
    <div role="status" className="space-y-4 px-6 pb-6">
      <p className="flex items-center gap-2 font-tape-display text-[24px] font-medium"><Check size={22} aria-hidden /> Saved {done.name} {done.version}</p>
      <p className="text-[15px] text-[#4A4E55]">It is in New setup, under Yours, private to this workspace. Setups made from an earlier version offer &ldquo;Update to {done.version}&rdquo; in their Look tab.</p>
      <button type="button" autoFocus onClick={onClose} className={BTN_PRIMARY}>Done</button>
    </div>
  );
}

function Body({ setupId, scenes, brand, ready, onClose }: { setupId: string; scenes: Scene[]; brand: Brand; ready: boolean; onClose: () => void }) {
  const f = useBuildForm(setupId, scenes, brand);
  const [shown, setShown] = useState<PackSlot>('startingSoon');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const look: Brand = { ...brand, colors: f.colors, fonts: f.fonts, graphics: f.style };
  const preview = scenes.find((s) => s.id === f.slots[shown]);
  const videoMissing = 'src' in f.stinger && !f.stinger.src;
  const save = async () => {
    setBusy(true); setError(null);
    const r = await saveBuiltPack(f.body());
    setBusy(false);
    if (r.error || !r.done) { setError(r.error ?? 'Could not save the pack.'); return; }
    setDone(r.done);
    void reloadWorkspacePacks();
  };
  if (done) return <Saved done={done} onClose={onClose} />;
  return (
    <div className="grid gap-6 px-6 pb-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Settings f={f} scenes={scenes} shown={shown} onShow={setShown} />
      <div className="space-y-4 lg:sticky lg:top-0 lg:self-start">
        <p className={H}>Preview: {SLOT_LABEL[shown]}</p>
        <div className="overflow-hidden rounded-[14px] border-2 border-black">{preview && <SceneRenderer tiles={TILES} scene={preview} scenes={scenes} mode="edit" asset={assetUrl} brand={look} />}</div>
        <p className="text-[14px] text-[#4A4E55]">{f.fields.length ? `Setups made from it can change: ${f.fields.map((x) => x.label).join(', ')}.` : 'Setups made from it keep these words; they can still edit any scene.'}</p>
        <p className="text-[13px] text-[#6B6F76]">Private to this workspace. Pictures and videos are copied into the pack; web pages and custom HTML cannot go in one.</p>
        {error && <p role="alert" className="rounded-[12px] bg-[#FFF1EE] px-3 py-2 text-[14px] text-[#7A1A0B]">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !ready || !f.name.trim() || videoMissing} onClick={() => void save()} className={BTN_PRIMARY}>
            {busy ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Saving the pack</> : f.isNext ? 'Save new version' : 'Save pack'}
          </button>
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
        </div>
        {!ready && <p className="text-[13px] text-[#6B6F76]">Waiting for your last edit to save…</p>}
      </div>
    </div>
  );
}

export function SavePackSheet({ open, onClose, setupId, scenes, brand, ready }: { open: boolean; onClose: () => void; setupId: string; scenes: Scene[]; brand: Brand; ready: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  useEffect(() => { if (!open) { setLoaded(false); return; } void reloadWorkspacePacks().then(() => setLoaded(true)); }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-labelledby="save-pack-title" className={`m-auto w-[min(1040px,calc(100vw-32px))] p-0 text-black backdrop:bg-black/30 ${DIALOG}`}>
      <div className="flex items-start gap-3 px-6 pb-3 pt-5">
        <div>
          <h2 id="save-pack-title" className="font-tape-display text-[30px] font-medium leading-tight">Save as a show pack</h2>
          <p className="mt-1 text-[15px] text-[#4A4E55]">These scenes become your own pack: five screens, a stinger and a style for lower thirds and moments.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className={`ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={18} aria-hidden /></button>
      </div>
      <div className="max-h-[76vh] overflow-y-auto">
        {open && !loaded && <p role="status" className="flex items-center gap-2 px-6 pb-6 text-[14px] text-[#4A4E55]"><Loader2 size={15} className="animate-spin" aria-hidden /> Loading your packs</p>}
        {open && loaded && <Body setupId={setupId} scenes={scenes} brand={brand} ready={ready} onClose={onClose} />}
      </div>
    </dialog>
  );
}
