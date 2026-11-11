'use client';

import { useRef, useState } from 'react';
import { API_BASE_URL } from '@/lib/api-config';
import type { Layer } from '@/lib/stage/scene';

/**
 * Exact values for the selected layer (OBS's Edit Transform) and its own
 * settings. Typing previews at once; leaving a field (or Enter) commits one
 * undo step and saves.
 */

const FIELD = 'w-full rounded-[8px] border border-[#C9CDD2] bg-white px-2 py-1.5 text-[14px] tabular-nums outline-none focus:border-black';
const LABEL = 'block text-[12px] text-[#6B6F76]';

type Edit = (patch: Partial<Layer>) => void;

function Num({ label, value, onPreview, onCommit, step = 0.5, min, max }: { label: string; value: number; onPreview: (v: number) => void; onCommit: () => void; step?: number; min?: number; max?: number }) {
  return (
    <label className={LABEL}>{label}
      <input type="number" step={step} min={min} max={max} value={Math.round(value * 100) / 100} onChange={(e) => e.target.value !== '' && onPreview(Number(e.target.value))} onBlur={onCommit} onKeyDown={(e) => e.key === 'Enter' && onCommit()} className={`${FIELD} mt-0.5`} />
    </label>
  );
}

async function upload(file: File): Promise<string | null> {
  const form = new FormData();
  form.append('file', file);
  const token = localStorage.getItem('token');
  const r = await fetch(`${API_BASE_URL}/api/setups/assets`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  const d = (await r.json().catch(() => ({}))) as { url?: string; message?: string };
  if (!d.url) throw new Error(d.message || 'Upload failed');
  return d.url;
}

function MediaField({ layer, onCommit }: { layer: Layer; onCommit: Edit }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<string | null>(null);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setState('Uploading…');
    try { const url = await upload(f); onCommit({ props: { src: url ?? '' } }); setState(null); } catch (e) { setState(e instanceof Error ? e.message : 'Upload failed'); }
  };
  return (
    <div>
      <input ref={input} type="file" accept={layer.type === 'image' ? 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml' : 'video/mp4,video/webm'} className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
      <button type="button" onClick={() => input.current?.click()} className="w-full rounded-full border-[1.5px] border-black px-3 py-2 text-[14px] font-medium hover:bg-black hover:text-white">{layer.props.src ? 'Replace file' : `Choose ${layer.type === 'image' ? 'an image' : 'a video'}`}</button>
      {state && <p role="status" className="mt-1 text-[12px] text-[#4A4E55]">{state}</p>}
    </div>
  );
}

function TypeFields({ layer, preview, commit }: { layer: Layer; preview: Edit; commit: Edit }) {
  const p = layer.props;
  const set = (k: string, v: string | number | boolean) => commit({ props: { [k]: v } });
  switch (layer.type) {
    case 'person': return (
      <>
        <label className={LABEL}>Shows
          <select value={String(p.bind)} onChange={(e) => set('bind', e.target.value)} className={`${FIELD} mt-0.5`}>
            <option value="host">The host</option><option value="speaker">Whoever is speaking</option>
            {Array.from({ length: 8 }, (_, i) => <option key={i} value={`guest-${i + 1}`}>Guest {i + 1}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={Boolean(p.nameTag)} onChange={(e) => set('nameTag', e.target.checked)} /> Name tag</label>
      </>
    );
    case 'grid': return <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={Boolean(p.nameTags)} onChange={(e) => set('nameTags', e.target.checked)} /> Name tags</label>;
    case 'screen': case 'image': case 'video': return (
      <>
        {layer.type !== 'screen' && <MediaField layer={layer} onCommit={commit} />}
        <label className={LABEL}>Fit<select value={String(p.fit)} onChange={(e) => set('fit', e.target.value)} className={`${FIELD} mt-0.5`}><option value="contain">Fit inside</option><option value="cover">Fill and crop</option></select></label>
        {layer.type === 'video' && <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={Boolean(p.loop)} onChange={(e) => set('loop', e.target.checked)} /> Loop</label>}
      </>
    );
    case 'text': return (
      <>
        <label className={LABEL}>Text<textarea rows={2} value={String(p.text)} onChange={(e) => preview({ props: { text: e.target.value } })} onBlur={() => commit({})} className={`${FIELD} mt-0.5`} /></label>
        <div className="grid grid-cols-2 gap-2">
          <Num label="Size" value={Number(p.size)} step={0.1} min={0.5} max={20} onPreview={(v) => preview({ props: { size: v } })} onCommit={() => commit({})} />
          <label className={LABEL}>Weight<select value={Number(p.weight)} onChange={(e) => set('weight', Number(e.target.value))} className={`${FIELD} mt-0.5`}>{[400, 500, 600, 700, 800].map((w) => <option key={w} value={w}>{w}</option>)}</select></label>
          <label className={LABEL}>Colour<input type="color" value={String(p.color).slice(0, 7)} onChange={(e) => set('color', e.target.value)} className="mt-0.5 h-9 w-full rounded-[8px]" /></label>
          <label className={LABEL}>Align<select value={String(p.align)} onChange={(e) => set('align', e.target.value)} className={`${FIELD} mt-0.5`}><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></label>
        </div>
        <label className={LABEL}>Background<input type="color" value={String(p.background).slice(0, 7)} onChange={(e) => set('background', `${e.target.value}cc`)} className="mt-0.5 h-9 w-full rounded-[8px]" /></label>
        <button type="button" onClick={() => set('background', '#00000000')} className="text-left text-[12px] underline">No background</button>
      </>
    );
    case 'color': return <label className={LABEL}>Colour<input type="color" value={String(p.color).slice(0, 7)} onChange={(e) => set('color', e.target.value)} className="mt-0.5 h-9 w-full rounded-[8px]" /></label>;
  }
}

export function Inspector({ layer, preview, commit }: { layer: Layer | null; preview: Edit; commit: Edit }) {
  if (!layer) return <p className="text-[14px] text-[#6B6F76]">Select a layer on the canvas or in the list to edit it. Drag to move, drag a corner to resize (Shift keeps the shape), hold Alt/Option on a handle to crop.</p>;
  const t = (k: 'x' | 'y' | 'w' | 'h' | 'rotation' | 'opacity' | 'radius', label: string, extra: { step?: number; min?: number; max?: number } = {}) => (
    <Num label={label} value={k === 'opacity' ? layer[k] * 100 : layer[k]} {...extra} onPreview={(v) => preview({ [k]: k === 'opacity' ? v / 100 : v })} onCommit={() => commit({})} />
  );
  const c = (k: 't' | 'r' | 'b' | 'l', label: string) => <Num label={label} value={layer.crop[k]} min={0} max={90} onPreview={(v) => preview({ crop: { ...layer.crop, [k]: v } })} onCommit={() => commit({})} />;
  return (
    <div className="space-y-4">
      <label className={LABEL}>Name<input value={layer.name} onChange={(e) => preview({ name: e.target.value })} onBlur={() => commit({})} className={`${FIELD} mt-0.5`} /></label>
      <fieldset><legend className="mb-1 text-[13px] font-medium">Position and size (% of the canvas)</legend>
        <div className="grid grid-cols-2 gap-2">{t('x', 'X')}{t('y', 'Y')}{t('w', 'Width', { min: 1 })}{t('h', 'Height', { min: 1 })}{t('rotation', 'Rotation°', { step: 1 })}{t('opacity', 'Opacity %', { step: 5, min: 0, max: 100 })}</div>
      </fieldset>
      <fieldset><legend className="mb-1 text-[13px] font-medium">Crop (% of the source)</legend>
        <div className="grid grid-cols-4 gap-2">{c('t', 'Top')}{c('r', 'Right')}{c('b', 'Bottom')}{c('l', 'Left')}</div>
      </fieldset>
      <div className="grid grid-cols-2 gap-2">{t('radius', 'Corners', { step: 1, min: 0, max: 50 })}</div>
      <fieldset className="space-y-2"><legend className="mb-1 text-[13px] font-medium">Settings</legend><TypeFields layer={layer} preview={preview} commit={commit} /></fieldset>
    </div>
  );
}
