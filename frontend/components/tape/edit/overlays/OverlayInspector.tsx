'use client';

import { ArrowDown, ArrowUp, Copy, Maximize, RotateCw, Trash2 } from 'lucide-react';
import { BrandContext } from '@/components/tape/setups/scenes/ColorField';
import { FiltersSection } from '@/components/tape/setups/scenes/FiltersSection';
import { ALIGN_ROW, Num, Section, ShapePicker } from '@/components/tape/setups/scenes/Inspector';
import { FIELD, LABEL, SourceFields, type Edit } from '@/components/tape/setups/scenes/SourceFields';
import { kindOf } from '@/components/tape/setups/scenes/sources';
import { alignLayers } from '@/components/tape/setups/scenes/useWorkspace';
import { Look, Txt, WidgetFields } from '@/components/tape/setups/scenes/WidgetFields';
import type { EditOverlay } from '@/lib/edit/doc';
import { overlayClock } from '@/lib/edit/overlays';
import { keyedLayer, patchAt } from '@/lib/edit/overlayKeys';
import type { Layer } from '@/lib/stage/scene';
import { CHECKBOX, FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import type { EditorKit } from './kit';
import { deleteOverlay, duplicateOverlay, orderOverlay } from './ops';
import { fitToMedia, Timing } from './Timing';
import { Animation } from './Animation';
import { OverlayMaskKey } from './OverlayMaskKey';
import { Keyframes } from './Keyframes';
import { useEditedTime } from '../usePlayer';
import { TitleFields } from '../titles/TitleFields';
import { isTitle } from '@/lib/edit/titles';

/**
 * Settings of one added source: the scene editor's own fields (Figma's design
 * panel: source settings, layout, filters, appearance, crop; setups/scenes/
 * Inspector.tsx and SourceFields.tsx are reused as they are), with what an
 * edit adds on top: when it is on screen, its sound, and what it is drawn
 * above. Typing shows at once; leaving a field is one undo step.
 */

const ICON = `grid h-8 w-8 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] disabled:border-[#C9CDD2] disabled:text-[#9AA0A8] ${FOCUS}`;
const QUICK = `flex flex-1 items-center justify-center gap-1 rounded-[10px] border-[1.5px] border-black bg-white py-1.5 text-[12px] hover:bg-[#F6F7F8] ${FOCUS}`;
const noTest = async () => null;

/**
 * A countdown and a clock run on the edit's time, so they are set differently
 * from the live ones (which count to a date and read the wall clock).
 */
function TimedWidgetFields({ layer, preview, commit }: { layer: Layer; preview: Edit; commit: Edit }) {
  const p = layer.props;
  const set = (props: Layer['props']) => commit({ props });
  if (p.kind === 'countdown') {
    const sec = Math.round(Number(p.until) / 1000) || 0;
    return (
      <>
        <Txt label="Title" k="title" p={p} preview={preview} commit={commit} />
        <label className={LABEL}>Counts down from (seconds)
          <input type="number" min={1} max={86400} value={sec > 86400 ? 10 : sec} onChange={(e) => e.target.value && set({ until: Math.max(1, Math.min(86400, Number(e.target.value))) * 1000 })} className={`${FIELD} mt-0.5`} />
        </label>
        <p className="text-[12px] text-[#6B6F76]">It starts counting when it comes on screen.</p>
        <Txt label="When it ends, show" k="text" p={p} preview={preview} commit={commit} />
        <Look p={p} set={set} number="Numbers" />
      </>
    );
  }
  if (p.kind === 'timer') {
    const sec = Math.round(Number(p.until) / 1000) || 0;
    return (
      <>
        <Txt label="Title" k="title" p={p} preview={preview} commit={commit} />
        <label className={LABEL}>Starts at (seconds)
          <input type="number" min={0} max={86400} value={sec > 86400 ? 0 : sec} onChange={(e) => e.target.value !== '' && set({ until: Math.max(0, Math.min(86400, Number(e.target.value))) * 1000 })} className={`${FIELD} mt-0.5`} />
        </label>
        <p className="text-[12px] text-[#6B6F76]">It counts up on the take clock while it is on screen.</p>
        <Look p={p} set={set} number="Numbers" />
      </>
    );
  }
  const d = new Date(Number(p.until) || 0);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return (
    <>
      <label className={LABEL}>Reads, when it comes on screen
        <input type="datetime-local" value={d.toISOString().slice(0, 16)} onChange={(e) => e.target.value && set({ until: new Date(e.target.value).getTime() })} className={`${FIELD} mt-0.5`} />
      </label>
      <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className={CHECKBOX} checked={Boolean(p.hour12)} onChange={(e) => set({ hour12: e.target.checked })} /> 12-hour time</label>
      <Txt label="Time zone" k="tz" p={p} preview={preview} commit={commit} />
      <Look p={p} set={set} />
    </>
  );
}

function Sound({ layer, preview, commit }: { layer: Layer; preview: Edit; commit: Edit }) {
  const silent = Boolean(layer.props.muted) || Boolean(layer.muted);
  const percent = Math.round((layer.volume ?? 1) * 100);
  return (
    <Section title="Sound">
      <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className={CHECKBOX} checked={!silent} onChange={(e) => commit({ muted: false, props: { muted: !e.target.checked } })} /> Play its sound</label>
      <label className={`flex items-center gap-2.5 text-[12px] text-[#4A4E55] ${silent ? 'opacity-50' : ''}`}>
        <span className="w-12 shrink-0">Volume</span>
        <input type="range" min={0} max={100} step={5} value={percent} disabled={silent} aria-label="Volume of this video" aria-valuetext={`${percent}%`}
          onChange={(e) => preview({ volume: Number(e.target.value) / 100 })} onPointerUp={() => commit({})} onKeyUp={() => commit({})} onBlur={() => commit({})} className={`h-1 min-w-0 flex-1 accent-black ${FOCUS}`} />
        <span className="w-10 shrink-0 text-right tabular-nums">{percent}%</span>
      </label>
    </Section>
  );
}

function Place({ layer, preview, commit }: { layer: Layer; preview: Edit; commit: Edit }) {
  const t = (k: 'x' | 'y' | 'w' | 'h' | 'rotation' | 'opacity' | 'radius', label: string, extra: { step?: number; min?: number; max?: number } = {}) => (
    <Num label={label} value={k === 'opacity' ? layer[k] * 100 : layer[k]} {...extra} onPreview={(v) => preview({ [k]: k === 'opacity' ? v / 100 : v })} onCommit={() => commit({})} />
  );
  const c = (k: 't' | 'r' | 'b' | 'l', label: string) => <Num label={label} value={layer.crop[k]} min={0} max={90} onPreview={(v) => preview({ crop: { ...layer.crop, [k]: v } })} onCommit={() => commit({})} />;
  return (
    <>
      <Section title="Layout">
        <div className="flex gap-1.5">
          <button type="button" onClick={() => commit({ x: 0, y: 0, w: 100, h: 100, rotation: 0 })} className={QUICK}><Maximize size={13} aria-hidden /> Fill</button>
          <button type="button" onClick={() => commit({ rotation: ((layer.rotation + 90 + 180) % 360) - 180 })} className={QUICK}><RotateCw size={13} aria-hidden /> 90°</button>
        </div>
        <div className="grid grid-cols-6 gap-1">{ALIGN_ROW.map(({ a, label, Icon }) => <button key={a} type="button" onClick={() => commit(alignLayers([layer], a)[layer.id] ?? {})} aria-label={label} title={label} className={`grid h-8 place-items-center rounded-[10px] border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}><Icon size={15} aria-hidden /></button>)}</div>
        <div className="grid grid-cols-2 gap-2">{t('x', 'X %')}{t('y', 'Y %')}{t('w', 'Width %', { min: 1 })}{t('h', 'Height %', { min: 1 })}{t('rotation', 'Rotation °', { step: 1 })}</div>
      </Section>
      <Section title="Filters"><FiltersSection layer={layer} preview={preview} commit={commit} /></Section>
      <Section title="Appearance">
        <p className={LABEL}>Shape</p>
        <ShapePicker layer={layer} commit={commit} />
        <div className="grid grid-cols-2 gap-2">{t('opacity', 'Opacity %', { step: 5, min: 0, max: 100 })}{t('radius', 'Corners', { step: 1, min: 0, max: 50 })}</div>
      </Section>
      <Section title="Crop (% of the source)"><div className="grid grid-cols-4 gap-2">{c('t', 'Top')}{c('r', 'Right')}{c('b', 'Bottom')}{c('l', 'Left')}</div></Section>
    </>
  );
}

export function OverlayInspector({ editor, overlay, kit }: { editor: Editor; overlay: EditOverlay; kit: EditorKit }) {
  const { store } = editor;
  const layer = overlay.layer;
  const kind = kindOf(layer);
  const at = store.doc.overlays.indexOf(overlay);
  // With keyframes, Layout shows and changes the keyframe at the playhead (lib/edit/overlayKeys.ts patchAt).
  const t = useEditedTime(editor.player, overlay.keys?.length ? 15 : 1);
  const clockNow = () => { const doc = store.current(); const o = doc.overlays.find((x) => x.id === overlay.id); return o ? overlayClock(doc, o, editor.player.time) : null; };
  const preview: Edit = (patch) => { const next = patchAt(store.current(), overlay.id, patch, clockNow()); if (next) store.preview(next); };
  const placed = overlay.keys?.length ? keyedLayer(overlay, overlayClock(store.doc, overlay, t) ?? 0) : layer;
  const commit: Edit = (patch) => {
    preview(patch);
    store.settle(`Changed ${layer.name}`);
    if (layer.type === 'video' && typeof patch.props?.src === 'string' && patch.props.src) fitToMedia(editor, overlay.id, patch.props.src);
  };
  const timed = layer.type === 'widget' && (layer.props.kind === 'countdown' || layer.props.kind === 'clock' || layer.props.kind === 'timer');
  return (
    <BrandContext.Provider value={kit.brand}>
      <div data-testid="edit-overlay-inspector" className="border-t border-[#E3E5E8] bg-white">
        <div className="flex items-center gap-1.5 border-b border-[#E3E5E8] px-4 py-3">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-[#C7F000]"><kind.Icon size={15} aria-hidden /></span>
          <input aria-label="Name" value={layer.name} onChange={(e) => preview({ name: e.target.value })} onBlur={() => commit({})} className="min-w-0 flex-1 rounded-[6px] px-1 py-1 text-[14px] font-semibold outline-none hover:bg-[#F1F2F4] focus:bg-white focus:outline-2 focus:outline-black" />
          <button type="button" onClick={() => orderOverlay(editor, overlay.id, 'forward')} disabled={at === store.doc.overlays.length - 1} aria-label="Bring forward" title="Bring forward (])" className={ICON}><ArrowUp size={14} aria-hidden /></button>
          <button type="button" onClick={() => orderOverlay(editor, overlay.id, 'backward')} disabled={at === 0} aria-label="Send backward" title="Send backward ([)" className={ICON}><ArrowDown size={14} aria-hidden /></button>
          <button type="button" onClick={() => duplicateOverlay(editor, overlay.id)} aria-label="Duplicate" title={editor.keys.hint('edit.duplicate') ? `Duplicate (${editor.keys.hint('edit.duplicate')})` : 'Duplicate'} className={ICON}><Copy size={14} aria-hidden /></button>
          <button type="button" onClick={() => deleteOverlay(editor, overlay.id)} aria-label={`Delete ${layer.name}`} title="Delete (Delete)" className={ICON}><Trash2 size={14} aria-hidden /></button>
        </div>
        <Section title="When it shows"><Timing editor={editor} overlay={overlay} /></Section>
        <Section title="Animation"><Animation editor={editor} overlay={overlay} /></Section>
        <Section title="Keyframes"><Keyframes editor={editor} overlay={overlay} /></Section>
        <Section title={`${kind.label} settings`}>
          {isTitle(layer) ? <TitleFields layer={layer} format={store.doc.format} preview={preview} commit={commit} /> : timed ? <TimedWidgetFields layer={layer} preview={preview} commit={commit} /> : layer.type === 'widget' ? <WidgetFields layer={layer} preview={preview} commit={commit} /> : <SourceFields layer={layer} preview={preview} commit={commit} onTest={noTest} scenes={kit.scenes} />}
        </Section>
        {layer.type === 'video' && <Sound layer={layer} preview={preview} commit={commit} />}
        <Place layer={placed} preview={preview} commit={commit} />
        <OverlayMaskKey editor={editor} overlay={overlay} />
      </div>
    </BrandContext.Provider>
  );
}
