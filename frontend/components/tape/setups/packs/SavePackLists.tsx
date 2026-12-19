'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { COLOR_TOKENS, TOKEN_LABEL, type ColorToken } from '@/lib/stage/brand';
import type { Scene } from '@/lib/stage/scene';
import { BUILD_LIMITS, fieldKey, wordLayers, type FieldAsk } from '@/lib/packs/builder';
import { PACK_SLOTS, SLOT_LABEL, type PackSlot, type ShowPack } from '@/lib/packs/types';
import { BTN_SECONDARY, FOCUS, INPUT } from '../../ui';
import { H } from './SavePackParts';

/**
 * The editable lists of "Save as pack" (docs/THEME_PACKS.md 14): palettes,
 * named words and the Show panel presets. Patterns: Figma's variable modes
 * (a palette is a named column of colours; add one, rename it in place,
 * remove it) for palettes; Canva's brand template "editable text" (pick a
 * text on a screen and name it) for words; StreamYard's banner list (a line
 * per preset with an x, "Add" at the end) for presets. All inline, no
 * second dialog; the server re-reads every list as choices only.
 */

export interface EditPalette { name: string; colors: Partial<Record<ColorToken, string>> }
const X_BTN = `grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`;
const ADD = `${BTN_SECONDARY} !h-9 !px-3 !text-[13px]`;

export function PaletteList({ palettes, base, onChange }: { palettes: EditPalette[]; base: Record<ColorToken, string>; onChange: (p: EditPalette[]) => void }) {
  const set = (i: number, p: EditPalette) => onChange(palettes.map((x, n) => (n === i ? p : x)));
  return (
    <section className="space-y-2">
      <h3 className={H}>Palettes</h3>
      <p className="text-[13px] text-[#4A4E55]">Main uses the colours above. Each palette here is one more set setups can switch to.</p>
      <ul className="space-y-2" aria-label="Palettes">
        {palettes.map((p, i) => (
          <li key={i} className="space-y-1.5 rounded-[14px] border border-[#E3E5E8] bg-white p-2.5" data-palette-row={i}>
            <div className="flex items-center gap-2">
              <input aria-label="Palette name" value={p.name} maxLength={30} onChange={(e) => set(i, { ...p, name: e.target.value })} className={`${INPUT} !py-1.5 !text-[14px]`} />
              <button type="button" aria-label={`Remove ${p.name || 'palette'}`} onClick={() => onChange(palettes.filter((_, n) => n !== i))} className={X_BTN}><X size={16} aria-hidden /></button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COLOR_TOKENS.map((t) => (
                <label key={t} className="flex items-center gap-1.5 text-[12px] text-[#4A4E55]" title={TOKEN_LABEL[t]}>
                  <input type="color" aria-label={`${p.name || 'Palette'} ${TOKEN_LABEL[t]}`} value={(p.colors[t] ?? base[t]).slice(0, 7)} onChange={(e) => set(i, { ...p, colors: { ...p.colors, [t]: e.target.value } })} className="h-7 w-9 rounded-[8px]" />{TOKEN_LABEL[t]}
                </label>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {palettes.length < BUILD_LIMITS.palettes && (
        <button type="button" onClick={() => onChange([...palettes, { name: `Palette ${palettes.length + 2}`, colors: { ...base } }])} className={ADD}><Plus size={14} aria-hidden /> New palette</button>
      )}
    </section>
  );
}

function AddWords({ scenes, slots, fields, onAdd }: { scenes: Scene[]; slots: Record<PackSlot, string>; fields: FieldAsk[]; onAdd: (f: FieldAsk) => void }) {
  const [slot, setSlot] = useState<PackSlot>('startingSoon');
  const options = wordLayers(scenes.find((s) => s.id === slots[slot]));
  const [layer, setLayer] = useState('');
  const pick = options.find((o) => o.key === layer) ?? options[0];
  const add = () => {
    if (!pick) return;
    const label = `${SLOT_LABEL[slot]}: ${pick.name}`.slice(0, 60);
    onAdd({ key: fieldKey(pick.name, fields), label, max: 80, targets: [{ slot, layer: pick.key, prop: pick.prop }] });
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-[13px] text-[#4A4E55]">Screen
        <select value={slot} onChange={(e) => { setSlot(e.target.value as PackSlot); setLayer(''); }} className={`${INPUT} mt-1 !py-1.5 !text-[14px]`}>{PACK_SLOTS.map((s) => <option key={s} value={s}>{SLOT_LABEL[s]}</option>)}</select>
      </label>
      <label className="min-w-0 flex-1 text-[13px] text-[#4A4E55]">Words on it
        <select value={pick?.key ?? ''} disabled={!options.length} onChange={(e) => setLayer(e.target.value)} className={`${INPUT} mt-1 !py-1.5 !text-[14px]`}>
          {options.length ? options.map((o) => <option key={o.key} value={o.key}>{o.name}</option>) : <option value="">No words on this screen</option>}
        </select>
      </label>
      <button type="button" disabled={!pick} onClick={add} className={ADD}><Plus size={14} aria-hidden /> Add words</button>
    </div>
  );
}

export function FieldList({ fields, scenes, slots, onChange }: { fields: FieldAsk[]; scenes: Scene[]; slots: Record<PackSlot, string>; onChange: (f: FieldAsk[]) => void }) {
  return (
    <section className="space-y-2">
      <h3 className={H}>Words setups can change</h3>
      {fields.length === 0 && <p className="text-[13px] text-[#6B6F76]">None yet. Setups made from the pack keep these words.</p>}
      <ul className="space-y-1.5" aria-label="Words setups can change">
        {fields.map((f, i) => (
          <li key={f.key} className="flex items-center gap-2" data-field-row={f.key}>
            <input aria-label="Name shown in the Look tab" value={f.label} maxLength={60} onChange={(e) => onChange(fields.map((x, n) => (n === i ? { ...x, label: e.target.value } : x)))} className={`${INPUT} !py-1.5 !text-[14px]`} />
            <span className="hidden shrink-0 text-[12px] text-[#6B6F76] sm:inline">{f.targets.map((t) => SLOT_LABEL[t.slot]).join(', ')}</span>
            <button type="button" aria-label={`Remove ${f.label}`} onClick={() => onChange(fields.filter((_, n) => n !== i))} className={X_BTN}><X size={16} aria-hidden /></button>
          </li>
        ))}
      </ul>
      {fields.length < BUILD_LIMITS.fields && <AddWords scenes={scenes} slots={slots} fields={fields} onAdd={(f) => onChange([...fields, f])} />}
    </section>
  );
}

function LineList({ label, lines, max, placeholder, onChange }: { label: string; lines: string[]; max: number; placeholder: string; onChange: (l: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => { const v = draft.trim(); if (v) { onChange([...lines, v.slice(0, max)]); setDraft(''); } };
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] font-semibold">{label}</p>
      <ul className="flex flex-wrap gap-1.5" aria-label={label}>
        {lines.map((l, i) => (
          <li key={`${l}-${i}`} className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-black py-0.5 pl-3 pr-1 text-[13px]">
            <span className="max-w-[260px] truncate">{l}</span>
            <button type="button" aria-label={`Remove ${l}`} onClick={() => onChange(lines.filter((_, n) => n !== i))} className={`grid h-7 w-7 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={13} aria-hidden /></button>
          </li>
        ))}
      </ul>
      {lines.length < BUILD_LIMITS.presets && (
        <div className="flex gap-2">
          <input aria-label={`New ${label.toLowerCase()}`} value={draft} maxLength={max} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} className={`${INPUT} !py-1.5 !text-[14px]`} />
          <button type="button" disabled={!draft.trim()} onClick={add} className={ADD}>Add</button>
        </div>
      )}
    </div>
  );
}

function LowerThirds({ items, onChange }: { items: ShowPack['presets']['lowerThirds']; onChange: (l: ShowPack['presets']['lowerThirds']) => void }) {
  const set = (i: number, k: 'title' | 'subtitle', v: string) => onChange(items.map((x, n) => (n === i ? { ...x, [k]: v } : x)));
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] font-semibold">Lower thirds</p>
      <ul className="space-y-1.5" aria-label="Lower thirds">
        {items.map((l, i) => (
          <li key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5">
            <input aria-label="Lower third title" value={l.title} maxLength={80} onChange={(e) => set(i, 'title', e.target.value)} className={`${INPUT} !py-1.5 !text-[14px]`} />
            <input aria-label="Lower third subtitle" value={l.subtitle} maxLength={120} onChange={(e) => set(i, 'subtitle', e.target.value)} className={`${INPUT} !py-1.5 !text-[14px]`} />
            <button type="button" aria-label={`Remove ${l.title || 'lower third'}`} onClick={() => onChange(items.filter((_, n) => n !== i))} className={X_BTN}><X size={16} aria-hidden /></button>
          </li>
        ))}
      </ul>
      {items.length < BUILD_LIMITS.presets && <button type="button" onClick={() => onChange([...items, { title: '', subtitle: '' }])} className={ADD}><Plus size={14} aria-hidden /> Add a lower third</button>}
    </div>
  );
}

export function PresetLists({ presets, onChange }: { presets: ShowPack['presets']; onChange: (p: ShowPack['presets']) => void }) {
  return (
    <section className="space-y-3">
      <h3 className={H}>Show panel presets</h3>
      <p className="text-[13px] text-[#4A4E55]">One press puts each on air from the Show panel. The first five show there.</p>
      <LowerThirds items={presets.lowerThirds} onChange={(lowerThirds) => onChange({ ...presets, lowerThirds })} />
      <LineList label="Moments" lines={presets.moments} max={40} placeholder="Let's go" onChange={(moments) => onChange({ ...presets, moments })} />
      <LineList label="Ticker lines" lines={presets.ticker} max={200} placeholder="Follow so you never miss a show" onChange={(ticker) => onChange({ ...presets, ticker })} />
    </section>
  );
}
