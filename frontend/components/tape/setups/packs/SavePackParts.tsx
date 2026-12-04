'use client';

import { Film } from 'lucide-react';
import { COLOR_TOKENS, FONTS, TOKEN_LABEL, type Brand, type ColorToken } from '@/lib/stage/brand';
import type { Scene } from '@/lib/stage/scene';
import { PACK_SLOTS, SLOT_LABEL, type PackSlot } from '@/lib/packs/types';
import { STINGERS, STINGER_LABEL, STYLES, STYLE_LABEL, type StingerPick } from '@/lib/packs/builder';
import type { WidgetStyle } from '@/lib/packs/art';
import { FOCUS, INPUT } from '../../ui';
import { FilePick } from '../scenes/SourceFields';

/**
 * The parts of "Save as pack" (SavePackSheet.tsx), each one calm row of the
 * tape look: pill radio groups (Keynote's theme chooser and OWN3D's scene
 * builder use the same chips for style and transition), a select per screen,
 * colour wells and font selects like the Look tab.
 */

export const H = 'text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]';
const PILL = `rounded-full border-[1.5px] border-black px-3 py-1.5 text-[13px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`;

export function SlotRows({ scenes, slots, shown, onSlot, onShow }: { scenes: Scene[]; slots: Record<PackSlot, string>; shown: PackSlot; onSlot: (slot: PackSlot, id: string) => void; onShow: (slot: PackSlot) => void }) {
  return (
    <section className="space-y-2">
      <h3 className={H}>Screens</h3>
      <ul className="space-y-1.5">
        {PACK_SLOTS.map((slot) => (
          <li key={slot} className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
            <button type="button" aria-pressed={shown === slot} onClick={() => onShow(slot)} className={`rounded-full px-2.5 py-1 text-left text-[13px] font-medium aria-pressed:bg-black aria-pressed:text-white hover:bg-[#F6F7F8] ${FOCUS}`}>{SLOT_LABEL[slot]}</button>
            <select aria-label={`Scene for ${SLOT_LABEL[slot]}`} value={slots[slot]} onChange={(e) => onSlot(slot, e.target.value)} className={`${INPUT} !py-1.5 !text-[14px]`}>
              {scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function StingerPicker({ value, onChange }: { value: StingerPick; onChange: (v: StingerPick) => void }) {
  const video = 'src' in value;
  return (
    <section className="space-y-2">
      <h3 className={H}>Stinger</h3>
      <div role="radiogroup" aria-label="Stinger" className="flex flex-wrap gap-1.5">
        {STINGERS.map((art) => <button key={art} type="button" role="radio" aria-checked={!video && value.art === art} onClick={() => onChange({ art })} className={PILL}>{STINGER_LABEL[art]}</button>)}
        <button type="button" role="radio" aria-checked={video} onClick={() => { if (!video) onChange({ src: '', cutAt: 500, ms: 1200 }); }} className={`${PILL} inline-flex items-center gap-1`}><Film size={13} aria-hidden /> Your video</button>
      </div>
      {video && (
        <div className="grid gap-2 rounded-[14px] border border-[#E3E5E8] p-3 sm:grid-cols-[minmax(0,1fr)_150px]">
          <div>
            <p className="mb-1.5 text-[13px] text-[#4A4E55]">{value.src ? 'Video ready. It plays between scenes.' : 'An MP4 or WebM, up to 15 MB. Transparent WebM works best.'}</p>
            <FilePick want="video" accept="video/mp4,video/webm" label={value.src ? 'Replace video' : 'Upload video'} onFiles={(u) => { if (u[0]) onChange({ ...value, src: u[0] }); }} />
          </div>
          <label className="block text-[13px] text-[#4A4E55]">Cut at (ms)
            <input type="number" min={0} max={5000} step={50} value={value.cutAt} onChange={(e) => onChange({ ...value, cutAt: Math.max(0, Math.min(5000, Number(e.target.value) || 0)) })} className={`${INPUT} mt-1 !py-1.5`} />
          </label>
        </div>
      )}
    </section>
  );
}

export function StylePicker({ value, onChange }: { value: WidgetStyle; onChange: (v: WidgetStyle) => void }) {
  return (
    <section className="space-y-2">
      <h3 className={H}>Lower thirds, moments and ticker</h3>
      <div role="radiogroup" aria-label="Graphics style" className="flex flex-wrap gap-1.5">
        {STYLES.map((s) => <button key={s} type="button" role="radio" aria-checked={value === s} onClick={() => onChange(s)} className={PILL}>{STYLE_LABEL[s]}</button>)}
      </div>
    </section>
  );
}

export function ColourFonts({ colors, fonts, onColors, onFonts }: { colors: Record<ColorToken, string>; fonts: Brand['fonts']; onColors: (c: Record<ColorToken, string>) => void; onFonts: (f: Brand['fonts']) => void }) {
  return (
    <section className="space-y-2">
      <h3 className={H}>Colours and fonts</h3>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {COLOR_TOKENS.map((t) => (
          <label key={t} className="flex items-center gap-2 rounded-[12px] border-[1.5px] border-[#E3E5E8] p-1.5 text-[13px]">
            <input type="color" value={colors[t].slice(0, 7)} onChange={(e) => onColors({ ...colors, [t]: e.target.value })} className="h-7 w-9 rounded-[8px]" />{TOKEN_LABEL[t]}
          </label>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(['heading', 'body'] as const).map((k) => (
          <label key={k} className="block text-[13px] text-[#4A4E55]">{k === 'heading' ? 'Headings' : 'Body'}
            <select value={fonts[k]} onChange={(e) => onFonts({ ...fonts, [k]: e.target.value })} className={`${INPUT} mt-1 !py-1.5 !text-[14px]`}>{FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select>
          </label>
        ))}
      </div>
    </section>
  );
}

export function PaletteChips({ palettes, kept, onToggle }: { palettes: Array<{ name: string }>; kept: Set<string>; onToggle: (name: string) => void }) {
  return (
    <section className="space-y-2">
      <h3 className={H}>Palettes</h3>
      <div className="flex flex-wrap gap-1.5">
        <span className="rounded-full bg-black px-3 py-1.5 text-[13px] font-medium text-white">Main (these colours)</span>
        {palettes.map((p) => <button key={p.name} type="button" aria-pressed={kept.has(p.name)} onClick={() => onToggle(p.name)} className={`rounded-full border-[1.5px] border-black px-3 py-1.5 text-[13px] font-medium aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`}>{p.name}</button>)}
      </div>
    </section>
  );
}
