'use client';

import { LAYOUT_LABELS, QUOTE_FONTS, QUOTE_LAYOUTS, QUOTE_SIZES, QUOTE_SIZE_IDS, type QuoteDefaults, type QuoteDraft, type QuotePicture, type QuoteStyle } from '@/lib/quotes/quotes';
import { INPUT, SEGMENT, SEGMENTED } from '../ui';

/**
 * A quote card's choices, one row each (Canva's and Headliner's quote card
 * panels: text, layout, size, picture, colours, font, logo). Every change
 * redraws the preview; nothing is saved until Save card.
 */

const LABEL = 'block text-[13px] font-medium text-[#4A4E55]';
const SWATCH = 'h-8 w-8 rounded-full border-[1.5px] border-black aria-pressed:ring-[3px] aria-pressed:ring-[#C7F000] aria-pressed:ring-offset-1';
const CUE_DARK = '#0A0A0A';
const LIME = '#C7F000';

interface Props {
  draft: QuoteDraft;
  defaults: QuoteDefaults;
  /** The speaker has a profile photo Cue can use. */
  speakerPhoto: boolean;
  onDraft: (patch: Partial<Omit<QuoteDraft, 'style'>>) => void;
  onStyle: (patch: Partial<QuoteStyle>) => void;
}

function Segments<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: Array<{ id: T; name: string; title?: string; disabled?: boolean }>; onPick: (v: T) => void }) {
  return (
    <div>
      <span className={LABEL}>{label}</span>
      <div role="radiogroup" aria-label={label} className={`${SEGMENTED} mt-1.5 flex-wrap !rounded-[20px]`}>
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} disabled={o.disabled} title={o.title} onClick={() => onPick(o.id)} className={`${SEGMENT} !px-3 !py-1 !text-[13px] disabled:opacity-40`}>{o.name}</button>
        ))}
      </div>
    </div>
  );
}

function Colours({ label, value, options, onPick }: { label: string; value: string; options: Array<{ name: string; color: string }>; onPick: (c: string) => void }) {
  const seen = new Set<string>();
  const unique = options.filter((o) => { const k = o.color.toUpperCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  return (
    <div>
      <span className={LABEL}>{label}</span>
      <div role="group" aria-label={label} className="mt-1.5 flex flex-wrap items-center gap-2">
        {unique.map((o) => (
          <button key={o.name} type="button" title={o.name} aria-label={`${label}: ${o.name}`} aria-pressed={o.color.toUpperCase() === value.toUpperCase()} onClick={() => onPick(o.color.toUpperCase())} className={SWATCH} style={{ background: o.color }} />
        ))}
        <label className="inline-flex items-center gap-1.5 text-[13px]">
          <input type="color" aria-label={`${label}: your own colour`} value={value.toLowerCase()} onChange={(e) => onPick(e.target.value.toUpperCase())} className={`${SWATCH} cursor-pointer p-0`} />
          Own
        </label>
      </div>
    </div>
  );
}

const readable = (hex: string): string => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.45 ? '#0A0A0A' : '#FFFFFF';
};

function TextFields({ draft, onDraft }: Pick<Props, 'draft' | 'onDraft'>) {
  return (
    <>
      <label className="block">
        <span className={LABEL}>Quote</span>
        <textarea value={draft.text} maxLength={280} rows={4} onChange={(e) => onDraft({ text: e.target.value })} className={`${INPUT} mt-1.5 resize-y`} data-testid="quote-text" />
        <span className="mt-1 block text-[12px] text-[#6B6F76]">{280 - draft.text.length} characters left. Curly quotes and line breaks are added for you.</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className={LABEL}>Speaker</span><input value={draft.speaker} maxLength={60} onChange={(e) => onDraft({ speaker: e.target.value })} className={`${INPUT} mt-1.5`} /></label>
        <label className="block"><span className={LABEL}>Show</span><input value={draft.show} maxLength={60} onChange={(e) => onDraft({ show: e.target.value })} className={`${INPUT} mt-1.5`} /></label>
      </div>
    </>
  );
}

export function QuoteControls({ draft, defaults, speakerPhoto, onDraft, onStyle }: Props) {
  const s = draft.style;
  const brand = defaults.brand;
  const backgrounds = [...(brand ? [{ name: 'Brand background', color: brand.background }, { name: 'Brand accent', color: brand.accent }] : []), { name: 'Black', color: CUE_DARK }, { name: 'White', color: '#FFFFFF' }, { name: 'Lime', color: LIME }];
  const accents = [...(brand ? [{ name: 'Brand accent', color: brand.accent }] : []), { name: 'Lime', color: LIME }, { name: 'Black', color: CUE_DARK }, { name: 'White', color: '#FFFFFF' }];
  const pictures: Array<{ id: QuotePicture; name: string; title?: string; disabled?: boolean }> = [
    { id: 'none', name: 'None' },
    { id: 'speaker', name: 'Speaker photo', disabled: !speakerPhoto, title: speakerPhoto ? undefined : 'No profile photo for this speaker' },
    { id: 'cover', name: 'Show cover', disabled: !defaults.cover, title: defaults.cover ? undefined : 'This show has no cover picture' },
  ];
  return (
    <div className="space-y-4">
      <TextFields draft={draft} onDraft={onDraft} />
      <Segments label="Layout" value={s.layout} options={QUOTE_LAYOUTS.map((id) => ({ id, name: LAYOUT_LABELS[id] }))} onPick={(layout) => onStyle({ layout })} />
      <Segments label="Size" value={s.size} options={QUOTE_SIZE_IDS.map((id) => ({ id, name: QUOTE_SIZES[id].label, title: QUOTE_SIZES[id].hint }))} onPick={(size) => onStyle({ size })} />
      <p className="-mt-2 text-[12px] text-[#6B6F76]">{QUOTE_SIZES[s.size].hint}</p>
      <Segments label="Picture" value={s.picture} options={pictures} onPick={(picture) => onStyle({ picture })} />
      <Colours label="Background" value={s.background} options={backgrounds} onPick={(background) => onStyle({ background, text: readable(background) })} />
      <Colours label="Text" value={s.text} options={[{ name: 'Black', color: CUE_DARK }, { name: 'White', color: '#FFFFFF' }, ...(brand ? [{ name: 'Brand text', color: brand.text }] : [])]} onPick={(text) => onStyle({ text })} />
      <Colours label="Accent" value={s.accent} options={accents} onPick={(accent) => onStyle({ accent })} />
      <div className="flex flex-wrap items-end gap-4">
        <label className="block">
          <span className={LABEL}>Font</span>
          <select value={s.font} onChange={(e) => onStyle({ font: e.target.value })} className={`${INPUT} mt-1.5 !w-auto !py-1.5`}>
            {QUOTE_FONTS.map((f) => <option key={f} value={f}>{f}{brand?.font === f ? ' (brand)' : ''}</option>)}
          </select>
        </label>
        <label className={`inline-flex items-center gap-2 pb-2 text-[14px] ${defaults.logo ? '' : 'opacity-50'}`} title={defaults.logo ? undefined : 'Add a logo to your brand kit to use it here'}>
          <input type="checkbox" checked={s.logo} disabled={!defaults.logo} onChange={(e) => onStyle({ logo: e.target.checked })} className="h-4 w-4 accent-black" />
          Brand logo
        </label>
      </div>
    </div>
  );
}
