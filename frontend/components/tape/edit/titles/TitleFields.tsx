'use client';

import { RotateCcw } from 'lucide-react';
import { ColorField } from '@/components/tape/setups/scenes/ColorField';
import { LABEL, type Edit } from '@/components/tape/setups/scenes/SourceFields';
import { Txt } from '@/components/tape/setups/scenes/WidgetFields';
import type { EditFormat } from '@/lib/edit/doc';
import { lookOf, templateOf, titleBox, TITLE_STYLES, type TitleStyle } from '@/lib/edit/titles';
import type { Layer } from '@/lib/stage/scene';
import { CHECKBOX, FOCUS } from '@/components/tape/ui';

/**
 * Settings of a title template (lib/edit/titles.ts), shown in the Added
 * panel's inspector in place of the generic widget fields: the words with
 * names that say what each line is for, the lower third's style, the logo,
 * text size, and colours that stay brand tokens until a fixed colour is
 * picked (Canva's brand kit swatches first). Typing shows at once; leaving a
 * field is one undo step.
 */

const STYLE_LABEL: Record<TitleStyle, string> = { brand: 'Brand', bar: 'Bar', pill: 'Pill', box: 'Box', minimal: 'Plain' };
const PILL = `rounded-full border-[1.5px] border-black px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
const SMALL = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;

/** Which words each template has, and what each line is called. */
const LINES: Record<ReturnType<typeof lookOf>, Array<{ k: 'title' | 'subtitle' | 'text'; label: string; area?: boolean }>> = {
  lower: [{ k: 'title', label: 'Name' }, { k: 'subtitle', label: 'Role or second line' }],
  opening: [{ k: 'title', label: 'Title' }, { k: 'subtitle', label: 'Line under it' }],
  chapter: [{ k: 'text', label: 'Label above' }, { k: 'title', label: 'Chapter title' }],
  quote: [{ k: 'title', label: 'Quote', area: true }, { k: 'subtitle', label: 'Who said it' }],
  end: [{ k: 'title', label: 'Title' }, { k: 'subtitle', label: 'Button line' }, { k: 'text', label: 'Links (one per line)', area: true }],
};

export function TitleFields({ layer, format, preview, commit }: { layer: Layer; format: EditFormat; preview: Edit; commit: Edit }) {
  const p = layer.props;
  const look = lookOf(layer);
  const set = (props: Layer['props']) => commit({ props });
  const size = Math.round((Number(p.size) || 1) * 100);
  const full = templateOf(look).full;
  return (
    <div data-testid="title-fields" className="space-y-2.5">
      {LINES[look].map((l) => <Txt key={l.k} label={l.label} k={l.k} p={p} preview={preview} commit={commit} area={l.area} />)}
      {look === 'lower' && (
        <div>
          <p className={LABEL}>Style</p>
          <div role="group" aria-label="Lower third style" className="mt-1 flex flex-wrap gap-1">
            {TITLE_STYLES.map((s) => <button key={s} type="button" aria-pressed={(p.style || 'brand') === s} onClick={() => set({ style: s })} className={PILL}>{STYLE_LABEL[s]}</button>)}
          </div>
          {p.style === 'brand' && <p className="mt-1 text-[12px] text-[#6B6F76]">Follows the name tag style of your brand kit.</p>}
        </div>
      )}
      {full && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className={CHECKBOX} checked={Boolean(p.logo)} onChange={(e) => set({ logo: e.target.checked })} /> Show the brand logo</label>}
      <label className={`flex items-center gap-2.5 text-[12px] text-[#4A4E55]`}>
        <span className="w-16 shrink-0">Text size</span>
        <input type="range" min={50} max={200} step={5} value={size} aria-label="Text size" aria-valuetext={`${size}%`}
          onChange={(e) => preview({ props: { size: Number(e.target.value) / 100 } })} onPointerUp={() => commit({})} onKeyUp={() => commit({})} onBlur={() => commit({})} className={`h-1 min-w-0 flex-1 accent-black ${FOCUS}`} />
        <span className="w-10 shrink-0 text-right tabular-nums">{size}%</span>
      </label>
      <ColorField label="Text" value={String(p.color)} onChange={(v) => set({ color: v })} />
      <ColorField label="Accent" value={String(p.accent)} onChange={(v) => set({ accent: v })} />
      <ColorField label="Background" value={String(p.background)} alpha={full && look !== 'chapter' ? '' : 'e6'} onChange={(v) => set({ background: v })} />
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => set({ color: '@text', accent: '@accent', background: full ? (look === 'chapter' ? '@background:eb' : '@background') : '@background:e6', font: '@heading' })} className={SMALL}><RotateCcw size={12} aria-hidden /> Brand colours</button>
        {!full && <button type="button" onClick={() => commit(titleBox(look, format))} className={SMALL}><RotateCcw size={12} aria-hidden /> Back to its place</button>}
      </div>
    </div>
  );
}
