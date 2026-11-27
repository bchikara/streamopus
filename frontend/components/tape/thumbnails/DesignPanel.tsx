'use client';

import type { ReactNode } from 'react';
import { ASPECTS, ASPECT_LABEL, LAYOUTS, LAYOUT_LABEL, type Design, type ThumbInfo } from '@/lib/thumbnails/design';
import { CARD_PICK, FOCUS, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { NotSetUp } from '../states/NotSetUp';

/**
 * The cover's controls, in the order people make one (Canva's thumbnail flow:
 * shape, layout, words, then colours): brand colours and heading font are
 * already in, so most covers need only the title. Every change redraws the
 * preview; nothing here is saved until Set as thumbnail.
 */

interface Props { info: ThumbInfo; design: Design; onChange: (patch: Partial<Design>) => void }

const LABEL = 'mb-1.5 block text-[14px] font-semibold';

function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return <section aria-labelledby={id}><h2 id={id} className={LABEL}>{title}</h2>{children}</section>;
}

/** A small sketch of each layout, so the choice is seen, not read. */
function LayoutSketch({ layout }: { layout: Design['layout'] }) {
  const bar = 'absolute rounded-[2px] bg-white';
  return (
    <span aria-hidden className="relative block aspect-video w-full overflow-hidden rounded-[8px] bg-[#6B6F76]">
      {layout === 'bottom' && <><span className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/80 to-transparent" /><span className={`${bar} bottom-[22%] left-[8%] h-[10%] w-[60%]`} /><span className={`${bar} bottom-[9%] left-[8%] h-[10%] w-[44%]`} /></>}
      {layout === 'panel' && <><span className="absolute inset-y-0 left-0 w-[44%] bg-[#121316]" /><span className={`${bar} left-[6%] top-[36%] h-[10%] w-[32%]`} /><span className={`${bar} left-[6%] top-[52%] h-[10%] w-[24%]`} /></>}
      {layout === 'center' && <><span className="absolute inset-0 bg-black/45" /><span className={`${bar} left-[18%] top-[34%] h-[13%] w-[64%]`} /><span className={`${bar} left-[26%] top-[53%] h-[13%] w-[48%]`} /></>}
      {layout === 'tag' && <><span className="absolute left-[7%] top-[12%] h-[13%] w-[52%] rounded-[2px] bg-[#C7F000]" /><span className="absolute left-[7%] top-[27%] h-[13%] w-[38%] rounded-[2px] bg-[#C7F000]" /></>}
    </span>
  );
}

function ColourField({ label, value, onPick }: { label: string; value: string; onPick: (v: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-[14px]">
      <input type="color" aria-label={`${label} colour`} value={value} onChange={(e) => onPick(e.target.value.toUpperCase())} className={`h-8 w-10 shrink-0 cursor-pointer rounded-[8px] border-[1.5px] border-black bg-white p-0.5 ${FOCUS}`} />
      {label}
    </label>
  );
}

function Toggle({ label, on, onFlip, disabled, testId }: { label: string; on: boolean; onFlip: () => void; disabled?: boolean; testId?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} data-testid={testId} onClick={onFlip} disabled={disabled} className={`flex items-center gap-2.5 text-[14px] disabled:opacity-50 ${FOCUS} rounded-full`}>
      <span className={`relative h-6 w-10 rounded-full border-[1.5px] border-black transition-colors ${on ? 'bg-[#C7F000]' : 'bg-white'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-black transition-[left] ${on ? 'left-[18px]' : 'left-0.5'}`} />
      </span>
      {label}
    </button>
  );
}

function TitleSection({ info, design, onChange }: Props) {
  return (
    <Section title="Title" id="thumb-title-h">
      <input data-testid="thumb-title" aria-labelledby="thumb-title-h" className={INPUT} value={design.title} maxLength={90} placeholder="A few strong words" onChange={(e) => onChange({ title: e.target.value })} />
      <p className="mt-1 text-[12px] text-[#4A4E55]">Up to two lines. Cue sizes it to fill the space; 3 to 6 words read best.</p>
      {info.ai.ideas.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Title ideas">
          {info.ai.ideas.map((t) => <button key={t} type="button" onClick={() => onChange({ title: t.slice(0, 90) })} className={`rounded-full border-[1.5px] border-[#E3E5E8] px-3 py-1 text-left text-[13px] hover:border-black ${FOCUS}`}>{t}</button>)}
        </div>
      )}
      {!info.ai.available && info.ai.ideas.length === 0 && (
        <NotSetUp testId="thumb-ai-unavailable" className="mt-2 text-[13px] text-[#4A4E55]" what="AI title ideas" plural fallback="Type your own, or start from the name." />
      )}
      <div className="mt-2"><Toggle label="Capitals" on={design.caps} onFlip={() => onChange({ caps: !design.caps })} /></div>
    </Section>
  );
}

function LookSection({ info, design, onChange }: Props) {
  const brand = info.brand;
  return (
    <Section title="Look" id="thumb-look-h">
      <div className="grid gap-3">
        <label className="text-[14px]">
          <span className="sr-only">Font</span>
          <select data-testid="thumb-font" aria-label="Font" value={design.font} onChange={(e) => onChange({ font: e.target.value })} className={INPUT}>
            {info.options.fonts.map((f) => <option key={f} value={f}>{f}{brand?.font === f ? ' (brand)' : ''}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {design.layout !== 'tag' && <ColourField label="Title" value={design.textColor} onPick={(v) => onChange({ textColor: v })} />}
          <ColourField label="Accent" value={design.accent} onPick={(v) => onChange({ accent: v })} />
          <ColourField label="Panel" value={design.panel} onPick={(v) => onChange({ panel: v })} />
        </div>
        {brand && (
          <button type="button" onClick={() => onChange({ accent: brand.colors.accent, panel: brand.colors.background, font: brand.font })} className={`self-start text-[13px] font-medium underline ${FOCUS}`}>Use my brand kit again</button>
        )}
        {design.layout !== 'tag' && <Toggle testId="thumb-outline" label="Outline and shadow" on={design.outline} onFlip={() => onChange({ outline: !design.outline })} />}
        <Toggle label={brand?.logo ? 'Brand logo' : 'Brand logo (add one in your brand kit)'} on={design.logo && Boolean(brand?.logo)} disabled={!brand?.logo} onFlip={() => onChange({ logo: !design.logo })} />
      </div>
    </Section>
  );
}

function CropSection({ design, onChange }: Omit<Props, 'info'>) {
  if (design.t === null) return null;
  const slider = (label: string, key: 'focusX' | 'focusY') => (
    <label className="block text-[14px]">
      {label}
      <input type="range" min={0} max={1} step={0.01} value={design[key]} onChange={(e) => onChange({ [key]: Number(e.target.value) })} className="mt-1 w-full accent-black" />
    </label>
  );
  return <Section title="Crop" id="thumb-crop-h"><div className="grid gap-2 sm:grid-cols-2">{slider('Left to right', 'focusX')}{slider('Top to bottom', 'focusY')}</div></Section>;
}

export function DesignPanel({ info, design, onChange }: Props) {
  return (
    <div className="space-y-6">
      <Section title="Shape" id="thumb-shape-h">
        <div role="radiogroup" aria-labelledby="thumb-shape-h" className={`${SEGMENTED} w-fit max-w-full flex-wrap`}>
          {ASPECTS.map((a) => <button key={a} type="button" role="radio" aria-checked={design.aspect === a} onClick={() => onChange({ aspect: a })} className={SEGMENT}>{ASPECT_LABEL[a]}</button>)}
        </div>
      </Section>
      <Section title="Layout" id="thumb-layout-h">
        <div role="radiogroup" aria-labelledby="thumb-layout-h" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {LAYOUTS.map((l) => (
            <button key={l} type="button" role="radio" data-testid={`thumb-layout-${l}`} aria-checked={design.layout === l} title={LAYOUT_LABEL[l].hint} onClick={() => onChange({ layout: l })} className={`${CARD_PICK} text-left`}>
              <LayoutSketch layout={l} />
              <span className="mt-1.5 block px-1 text-[13px] font-medium">{LAYOUT_LABEL[l].name}</span>
            </button>
          ))}
        </div>
      </Section>
      <TitleSection info={info} design={design} onChange={onChange} />
      <LookSection info={info} design={design} onChange={onChange} />
      <CropSection design={design} onChange={onChange} />
    </div>
  );
}
