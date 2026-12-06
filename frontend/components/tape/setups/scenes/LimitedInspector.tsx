'use client';

import { heardOnly, type Layer } from '@/lib/stage/scene';
import { LIMITED_REASON, producerFields } from '@/lib/stage/producerLimits';
import { kindOf } from './sources';
import { FIELD, LABEL, type Edit } from './SourceFields';
import { ColorField } from './ColorField';
import { ALIGN_ROW, Num, Section } from './Inspector';
import type { Align } from './useWorkspace';

/**
 * Properties for a producer who may only arrange and reword (studio
 * leftovers #2, backend utils/producerSceneRules.ts): the layer's words and
 * colours and its place on the canvas. The source itself (device, link,
 * media, filters, crop, shape, sound, animation) is not offered, with the
 * reason said once, so nothing here is refused on save.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const LABELS: Record<string, string> = { text: 'Text', title: 'Title', subtitle: 'Second line', color: 'Colour', accent: 'Accent', background: 'Background', textColor: 'Text colour', stroke: 'Outline' };

export function LimitedInspector({ layer, preview, commit, onAlign }: { layer: Layer; preview: Edit; commit: Edit; onAlign: (a: Align) => void }) {
  const kind = kindOf(layer);
  const fields = producerFields(layer.props);
  const box = (k: 'x' | 'y' | 'w' | 'h', label: string) => <Num label={label} value={layer[k]} min={k === 'w' || k === 'h' ? 1 : undefined} onPreview={(v) => preview({ [k]: v })} onCommit={() => commit({})} />;
  return (
    <div data-testid="limited-inspector">
      <div className="flex items-center gap-2 border-b border-[#E3E5E8] px-4 py-3">
        <span className="grid h-7 w-7 place-items-center rounded-[8px] bg-[#C7F000]"><kind.Icon size={15} aria-hidden /></span>
        <p className="min-w-0 flex-1 truncate text-[14px] font-semibold">{layer.name}</p>
      </div>
      {fields.length > 0 && (
        <Section title="Words and colours">
          {fields.map((f) => (f.colour
            ? <ColorField key={f.key} label={LABELS[f.key] ?? f.key} value={f.value} onChange={(v) => commit({ props: { [f.key]: v } })} />
            : (
              <label key={f.key} className={LABEL}>{LABELS[f.key] ?? f.key}
                <input value={f.value} onChange={(e) => preview({ props: { [f.key]: e.target.value } })} onBlur={() => commit({})} className={`${FIELD} mt-0.5`} />
              </label>
            )))}
        </Section>
      )}
      {!heardOnly(layer) && (
        <Section title="Layout">
          <div className="grid grid-cols-6 gap-1">{ALIGN_ROW.map(({ a, label, Icon }) => <button key={a} type="button" onClick={() => onAlign(a)} aria-label={label} title={label} className={`grid h-8 place-items-center rounded-[10px] border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}><Icon size={15} aria-hidden /></button>)}</div>
          <div className="grid grid-cols-2 gap-2">{box('x', 'X %')}{box('y', 'Y %')}{box('w', 'Width %')}{box('h', 'Height %')}</div>
        </Section>
      )}
      <p role="note" className="px-4 py-3 text-[12px] text-[#4A4E55]">{kind.label} settings, filters, crop and sound stay as the host set them. {LIMITED_REASON}</p>
    </div>
  );
}
