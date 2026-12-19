'use client';

import { Fragment } from 'react';
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, Maximize, RotateCw } from 'lucide-react';
import { heardOnly, newId, type Filter, type Layer, type Scene } from '@/lib/stage/scene';
import { kindOf } from './sources';
import { FIELD, LABEL, SourceFields, type Edit } from './SourceFields';
import type { Align } from './useWorkspace';
import { FiltersSection } from './FiltersSection';
import { ANIMATABLE, MotionSection } from './MotionSection';

/**
 * Right panel, Figma's design panel: sections for Layout, Appearance, Crop and
 * the source's own settings. Typing previews at once; leaving a field commits
 * one undo step and saves. With nothing selected it shows the scene.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
export const ALIGN_ROW: Array<{ a: Align; label: string; Icon: typeof Maximize }> = [
  { a: 'left', label: 'Align to left edge', Icon: AlignStartVertical }, { a: 'hcenter', label: 'Centre horizontally', Icon: AlignCenterVertical },
  { a: 'right', label: 'Align to right edge', Icon: AlignEndVertical }, { a: 'top', label: 'Align to top', Icon: AlignStartHorizontal },
  { a: 'vcenter', label: 'Centre vertically', Icon: AlignCenterHorizontal }, { a: 'bottom', label: 'Align to bottom', Icon: AlignEndHorizontal },
];
type ShapeId = 'rect' | 'rounded' | 'pill' | 'circle' | 'hexagon' | 'diamond';
const SHAPES: Array<{ id: ShapeId; label: string; clip: string }> = [
  { id: 'rect', label: 'Rectangle', clip: 'none' }, { id: 'rounded', label: 'Rounded', clip: 'inset(0 round 22%)' },
  { id: 'pill', label: 'Pill', clip: 'inset(0 round 9999px)' }, { id: 'circle', label: 'Circle', clip: 'circle(closest-side)' },
  { id: 'hexagon', label: 'Hexagon', clip: 'polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%)' }, { id: 'diamond', label: 'Diamond', clip: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)' },
];

/**
 * The shape of any source (a round webcam is the classic streamer look;
 * Streamlabs and OBS do it with a mask). Kept as the layer's mask filter, so
 * the stream draws it the same way.
 */
export function ShapePicker({ layer, commit }: { layer: Layer; commit: Edit }) {
  const filters = layer.filters ?? [];
  const mask = filters.find((f) => f.type === 'mask');
  const current: ShapeId = mask && mask.type === 'mask' && mask.on ? mask.shape : 'rect';
  const pick = (id: ShapeId) => {
    const rest = filters.filter((f) => f.type !== 'mask');
    commit({ filters: id === 'rect' ? rest : [...rest, { id: mask?.id ?? newId(), type: 'mask', on: true, shape: id } as Filter] });
  };
  return (
    <div role="radiogroup" aria-label="Shape" className="grid grid-cols-6 gap-1">
      {SHAPES.map((sh) => (
        <button key={sh.id} type="button" role="radio" aria-checked={current === sh.id} onClick={() => pick(sh.id)} title={sh.label} aria-label={sh.label}
          className={`grid h-9 place-items-center rounded-[8px] border ${current === sh.id ? 'border-black bg-[#C7F000]' : 'border-[#D5D8DC] hover:border-black'} ${FOCUS}`}>
          <span className="block h-4 w-5 bg-black" style={{ clipPath: sh.clip === 'none' ? undefined : sh.clip }} />
        </button>
      ))}
    </div>
  );
}

const QUICK = `flex flex-1 items-center justify-center gap-1 rounded-[10px] border-[1.5px] border-black bg-white py-1.5 text-[12px] hover:bg-[#F6F7F8] ${FOCUS}`;

export function Num({ label, value, onPreview, onCommit, step = 0.5, min, max }: { label: string; value: number; onPreview: (v: number) => void; onCommit: () => void; step?: number; min?: number; max?: number }) {
  return (
    <label className={LABEL}>{label}
      <input type="number" step={step} min={min} max={max} value={Math.round(value * 100) / 100} onChange={(e) => e.target.value !== '' && onPreview(Number(e.target.value))} onBlur={onCommit} onKeyDown={(e) => e.key === 'Enter' && onCommit()} className={`${FIELD} mt-0.5`} />
    </label>
  );
}

export const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="space-y-2 border-b border-[#E3E5E8] px-4 py-4 last:border-b-0"><h3 className="text-[12px] font-semibold">{title}</h3>{children}</section>
);

function SceneInfo({ scene, onRename }: { scene: Scene; onRename: (n: string) => void }) {
  return (
    <>
      <Section title="Scene">
        <label className={LABEL}>Name<input key={scene.id} defaultValue={scene.name} onBlur={(e) => e.target.value.trim() && onRename(e.target.value.trim())} className={`${FIELD} mt-0.5`} /></label>
        <p className="text-[12px] text-[#6B6F76]">{scene.layers.length} source{scene.layers.length === 1 ? '' : 's'}. Select one on the canvas or in Sources to edit it.</p>
      </Section>
      <Section title="Shortcuts">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px] text-[#4A4E55]">
          {[['Drag', 'Move'], ['Shift + corner', 'Keep the shape'], ['Alt + handle', 'Crop'], ['Arrows', 'Nudge (Shift for more)'], ['⌘D', 'Duplicate'], ['Delete', 'Remove'], ['⌘Z', 'Undo']].map(([k, v]) => <Fragment key={k}><dt className="font-medium text-black">{k}</dt><dd>{v}</dd></Fragment>)}
        </dl>
      </Section>
    </>
  );
}

export function Inspector({ layer, scene, scenes, preview, commit, onRenameScene, onTest, onAlign, onResetToPack }: {
  layer: Layer | null; scene: Scene; scenes: Scene[]; preview: Edit; commit: Edit; onRenameScene: (n: string) => void; onTest: (k: 'display' | 'desktop') => Promise<string | null>;
  /** Align to the canvas (Figma's align row for one object). */
  onAlign: (a: Align) => void;
  /** A show pack layer the creator moved: put it back as the pack has it (Figma's "Reset" on an override). */
  onResetToPack?: () => void;
}) {
  if (!layer) return <SceneInfo scene={scene} onRename={onRenameScene} />;
  const kind = kindOf(layer);
  const shows = !heardOnly(layer);
  const t = (k: 'x' | 'y' | 'w' | 'h' | 'rotation' | 'opacity' | 'radius', label: string, extra: { step?: number; min?: number; max?: number } = {}) => (
    <Num label={label} value={k === 'opacity' ? layer[k] * 100 : layer[k]} {...extra} onPreview={(v) => preview({ [k]: k === 'opacity' ? v / 100 : v })} onCommit={() => commit({})} />
  );
  const c = (k: 't' | 'r' | 'b' | 'l', label: string) => <Num label={label} value={layer.crop[k]} min={0} max={90} onPreview={(v) => preview({ crop: { ...layer.crop, [k]: v } })} onCommit={() => commit({})} />;
  return (
    <>
      <div className="flex items-center gap-2 border-b border-[#E3E5E8] px-4 py-3">
        <span className="grid h-7 w-7 place-items-center rounded-[8px] bg-[#C7F000]"><kind.Icon size={15} aria-hidden /></span>
        <input aria-label="Source name" value={layer.name} onChange={(e) => preview({ name: e.target.value })} onBlur={() => commit({})} className="min-w-0 flex-1 rounded-[6px] px-1 py-1 text-[14px] font-semibold outline-none hover:bg-[#F1F2F4] focus:bg-white focus:outline-2 focus:outline-black" />
      </div>
      {layer.pack?.edited && onResetToPack && (
        <div className="flex items-center gap-2 border-b border-[#E3E5E8] px-4 py-2.5 text-[13px] text-[#4A4E55]">
          <span className="min-w-0 flex-1">Moved from the pack&apos;s place. Pack updates leave it as it is.</span>
          <button type="button" onClick={onResetToPack} className={`shrink-0 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium text-black hover:bg-[#F6F7F8] ${FOCUS}`}>Reset to pack</button>
        </div>
      )}
      <Section title={`${kind.label} settings`}><SourceFields layer={layer} preview={preview} commit={commit} onTest={onTest} scenes={scenes.filter((s) => s.id !== scene.id)} /></Section>
      {ANIMATABLE.includes(layer.type) && !heardOnly(layer) && <Section title="Animation"><MotionSection layer={layer} preview={preview} commit={commit} /></Section>}
      {shows && (
        <Section title="Layout">
          <div className="flex gap-1.5">
            <button type="button" onClick={() => commit({ x: 0, y: 0, w: 100, h: 100, rotation: 0 })} className={QUICK}><Maximize size={13} aria-hidden /> Fill</button>
            <button type="button" onClick={() => commit({ rotation: ((layer.rotation + 90 + 180) % 360) - 180 })} className={QUICK}><RotateCw size={13} aria-hidden /> 90°</button>
          </div>
          <div className="grid grid-cols-6 gap-1">{ALIGN_ROW.map(({ a, label, Icon }) => <button key={a} type="button" onClick={() => onAlign(a)} aria-label={label} title={label} className={`grid h-8 place-items-center rounded-[10px] border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}><Icon size={15} aria-hidden /></button>)}</div>
          <div className="grid grid-cols-2 gap-2">{t('x', 'X %')}{t('y', 'Y %')}{t('w', 'Width %', { min: 1 })}{t('h', 'Height %', { min: 1 })}{t('rotation', 'Rotation °', { step: 1 })}</div>
        </Section>
      )}
      {shows && <Section title="Filters"><FiltersSection layer={layer} preview={preview} commit={commit} /></Section>}
      {shows && (
        <Section title="Appearance">
          <p className={LABEL}>Shape</p>
          <ShapePicker layer={layer} commit={commit} />
          <div className="grid grid-cols-2 gap-2">{t('opacity', 'Opacity %', { step: 5, min: 0, max: 100 })}{t('radius', 'Corners', { step: 1, min: 0, max: 50 })}</div>
        </Section>
      )}
      {shows && <Section title="Crop (% of the source)"><div className="grid grid-cols-4 gap-2">{c('t', 'Top')}{c('r', 'Right')}{c('b', 'Bottom')}{c('l', 'Left')}</div></Section>}
    </>
  );
}
