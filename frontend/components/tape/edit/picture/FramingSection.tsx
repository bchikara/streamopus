'use client';

import { useEffect } from 'react';
import { FlipHorizontal2, FlipVertical2, Move, RotateCcw, RotateCw } from 'lucide-react';
import { LIMITS, type Picture, type PictureCrop, type Rotation } from '@/lib/edit/picture';
import type { Editor } from '../editor';
import { ICON_BTN, Section, SliderRow, TOOL_BTN, percent, type PictureTarget } from './controls';
import { pictureUi, usePictureUi } from './pictureUi';

/**
 * Framing of one person's picture: turn by 90 degrees and flip (Clipchamp's floating toolbar:
 * one press each, the common fix for a phone video that opens on its side or a mirrored webcam),
 * zoom, and the part kept in view by dragging the picture in the preview (Riverside's editor:
 * drag a speaker's tile to reframe it), plus a crop from each edge.
 */

const EDGES: Array<{ key: keyof PictureCrop; label: string }> = [
  { key: 't', label: 'Top' }, { key: 'b', label: 'Bottom' }, { key: 'l', label: 'Left' }, { key: 'r', label: 'Right' },
];

const turn = (r: Picture['rotate'], by: 90 | -90): Rotation | undefined => {
  const next = (((r ?? 0) + by) % 360 + 360) % 360;
  return next === 0 ? undefined : (next as Rotation);
};

function useReframe(editor: Editor, target: PictureTarget) {
  const ui = usePictureUi();
  const on = ui.tool?.kind === 'frame' && ui.tool.personId === target.personId && ui.tool.picture === target.kind;
  useEffect(() => {
    if (!on) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter') { e.stopPropagation(); pictureUi.setTool(null); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [on]);
  // The picture moves while it is dragged; letting go is one undo step.
  const toggle = () => {
    if (on) { pictureUi.setTool(null); return; }
    pictureUi.setTool({
      kind: 'frame', personId: target.personId, picture: target.kind, src: target.here,
      onFocus: (fx, fy, done) => {
        const cur = editor.store.current().people[target.personId];
        const base = (target.src ? cur?.bySource?.[target.src]?.[target.kind] : cur?.[target.kind]) ?? {};
        target.preview({ ...base, fx, fy });
        if (done) target.settle(`Reframed ${target.name}`);
      },
    });
  };
  return { on, toggle };
}

export function FramingSection({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const p = target.picture;
  const reframe = useReframe(editor, target);
  const crop = p.crop ?? { t: 0, r: 0, b: 0, l: 0 };
  const zoom = p.zoom ?? 1;
  const set = (next: Picture, label: string) => target.set(next, label);
  return (
    <Section title="Framing">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={ICON_BTN} aria-label="Turn left" title="Turn left" data-testid="picture-turn-left" onClick={() => set({ ...p, rotate: turn(p.rotate, -90) }, `Turned ${target.name} left`)}><RotateCcw size={15} aria-hidden /></button>
        <button type="button" className={ICON_BTN} aria-label="Turn right" title="Turn right" data-testid="picture-turn-right" onClick={() => set({ ...p, rotate: turn(p.rotate, 90) }, `Turned ${target.name} right`)}><RotateCw size={15} aria-hidden /></button>
        <button type="button" className={ICON_BTN} aria-label="Flip left to right" title="Flip left to right" aria-pressed={Boolean(p.flipH)} onClick={() => set({ ...p, flipH: !p.flipH }, `Flipped ${target.name}`)}><FlipHorizontal2 size={15} aria-hidden /></button>
        <button type="button" className={ICON_BTN} aria-label="Flip upside down" title="Flip upside down" aria-pressed={Boolean(p.flipV)} onClick={() => set({ ...p, flipV: !p.flipV }, `Flipped ${target.name} upside down`)}><FlipVertical2 size={15} aria-hidden /></button>
        {p.rotate ? <span className="text-[12px] text-[#4A4E55]">Turned {p.rotate}°</span> : null}
      </div>
      <SliderRow label="Zoom" testId="picture-zoom" value={zoom} min={LIMITS.zoom[0]} max={LIMITS.zoom[1]} step={0.05} show={percent}
        onChange={(v) => target.preview({ ...p, zoom: v })} onDone={() => target.settle(`Zoomed ${target.name}`)} onReset={() => set({ ...p, zoom: 1 }, `Reset ${target.name}’s zoom`)} />
      <div className="flex items-center gap-2">
        <button type="button" className={TOOL_BTN} aria-pressed={reframe.on} onClick={reframe.toggle} data-testid="picture-reframe"><Move size={14} aria-hidden /> {reframe.on ? 'Done' : 'Reframe'}</button>
        {(p.fx !== undefined || p.fy !== undefined) && <button type="button" className="text-[12px] underline" onClick={() => { const n = { ...p }; delete n.fx; delete n.fy; set(n, `Centred ${target.name}`); }}>Centre</button>}
      </div>
      {reframe.on && <p role="status" className="rounded-[10px] bg-[#F4FBD0] px-2.5 py-1.5 text-[12px] text-black">Drag {target.name}’s picture in the preview. {zoom <= 1 && !p.crop ? 'Zoom in first to have room to move.' : ''}</p>}
      <details className="group" open={Boolean(p.crop)}>
        <summary className="cursor-pointer text-[12px] font-medium text-[#4A4E55]">Crop</summary>
        <div className="mt-2 space-y-2">
          {EDGES.map((e) => (
            <SliderRow key={e.key} label={e.label} testId={`picture-crop-${e.key}`} value={crop[e.key]} min={0} max={LIMITS.crop[1]} step={0.01} show={percent}
              onChange={(v) => target.preview({ ...p, crop: { ...crop, [e.key]: v } })} onDone={() => target.settle(`Cropped ${target.name}`)}
              onReset={() => set({ ...p, crop: { ...crop, [e.key]: 0 } }, `Reset ${target.name}’s crop`)} />
          ))}
        </div>
      </details>
    </Section>
  );
}
