'use client';

import { useRef, useState } from 'react';
import type { Layer } from '@/lib/stage/scene';
import { CODE_LANGS, LANG_LABEL, LIVE_LIMITS, cleanCode, cleanLines, type CodeLang } from '@/lib/stage/liveSources';
import { Segments } from '@/components/tape/Segments';
import { CHECKBOX } from '@/components/tape/ui';
import { BTN, CHECK, FIELD, LABEL, sendFile, type Edit } from './SourceFields';
import { ColorField } from './ColorField';

/**
 * Properties of the code and 3D sources (OBS's Properties dialog): their
 * starting look, saved with the scene. During the show the presenter changes
 * them live from the studio (components/studio/liveSources), which never
 * edits the saved scene.
 */

export function CodeFields({ p, preview, commit }: { p: Layer['props']; preview: Edit; commit: Edit }) {
  const set = (props: Layer['props']) => commit({ props });
  const [lines, setLines] = useState(String(p.lines ?? ''));
  return (
    <>
      <label className={LABEL}>Starting code
        <textarea rows={8} spellCheck={false} value={String(p.code ?? '')} maxLength={LIVE_LIMITS.codeChars}
          onChange={(e) => preview({ props: { code: cleanCode(e.target.value) } })} onBlur={() => commit({})}
          className={`${FIELD} mt-0.5 font-mono text-[12px]`} />
      </label>
      <label className={LABEL}>Language
        <select value={String(p.lang)} onChange={(e) => set({ lang: e.target.value as CodeLang })} className={`${FIELD} mt-0.5`}>
          {CODE_LANGS.map((l) => <option key={l} value={l}>{LANG_LABEL[l]}</option>)}
        </select>
      </label>
      <Segments label="Theme" value={p.theme === 'light' ? 'light' : 'dark'} options={[{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }]} onPick={(v) => set({ theme: v })} />
      <label className={LABEL}>Text size
        <input type="number" step={0.1} min={LIVE_LIMITS.sizeMin} max={LIVE_LIMITS.sizeMax} value={Number(p.size)} onChange={(e) => e.target.value && set({ size: Number(e.target.value) })} className={`${FIELD} mt-0.5`} />
      </label>
      <label className={LABEL}>Point at lines (like 3 or 3-5, 9)
        <input value={lines} onChange={(e) => setLines(e.target.value)} onBlur={() => set({ lines: cleanLines(lines) })} className={`${FIELD} mt-0.5`} />
      </label>
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={p.numbers !== false} onChange={(e) => set({ numbers: e.target.checked })} /> Line numbers</label>
      <p className="text-[12px] text-[#6B6F76]">In the studio, open it from the stage to type, paste and point at lines live. What you type there is kept with that session.</p>
    </>
  );
}

const MODEL_ACCEPT = '.glb,.gltf,model/gltf-binary,model/gltf+json';

function ModelPick({ has, onUrl }: { has: boolean; onUrl: (url: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { setState('3D models can be up to 25 MB. Export it with smaller textures.'); return; }
    setState('Uploading…');
    try {
      const d = await sendFile('/api/setups/assets', file, 'model');
      if (typeof d.url === 'string') onUrl(d.url);
      setState(null);
    } catch (e) { setState(e instanceof Error ? e.message : 'Upload failed. Try again.'); }
    if (input.current) input.current.value = '';
  };
  return (
    <div>
      <input ref={input} type="file" accept={MODEL_ACCEPT} className="sr-only" aria-label="Choose a 3D model" onChange={(e) => void pick(e.target.files?.[0])} />
      <button type="button" onClick={() => input.current?.click()} className={BTN}>{has ? 'Replace model' : 'Choose a 3D model'}</button>
      {state && <p role="status" className="mt-1 text-[12px] text-[#4A4E55]">{state}</p>}
    </div>
  );
}

export function ModelFields({ p, set }: { p: Layer['props']; set: (props: Layer['props']) => void }) {
  return (
    <>
      <ModelPick has={Boolean(p.src)} onUrl={(src) => set({ src })} />
      <p className="text-[12px] text-[#6B6F76]">glTF 2.0: one .glb file (or a .gltf with everything inside), up to 25 MB, without Draco compression.</p>
      <label className={CHECK}><input type="checkbox" className={CHECKBOX} checked={p.spin === true} onChange={(e) => set({ spin: e.target.checked })} /> Auto-rotate</label>
      <label className={LABEL}>Zoom
        <input type="number" step={0.1} min={LIVE_LIMITS.zoomMin} max={LIVE_LIMITS.zoomMax} value={Number(p.zoom ?? 1)} onChange={(e) => e.target.value && set({ zoom: Number(e.target.value) })} className={`${FIELD} mt-0.5`} />
      </label>
      <ColorField label="Background" value={String(p.background ?? '#00000000')} alpha="cc" onChange={(v) => set({ background: v })} />
      <button type="button" onClick={() => set({ background: '#00000000' })} className="text-left text-[12px] underline">No background</button>
      <p className="text-[12px] text-[#6B6F76]">In the studio, turn and zoom it from the stage; everyone and the stream follow your view.</p>
    </>
  );
}
