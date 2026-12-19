'use client';

import { useState } from 'react';
import { DEFAULT_TRANSITION, type Scene, type Transition } from '@/lib/stage/scene';
import { FIELD, FilePick, LABEL } from './SourceFields';

/**
 * A scene's own settings (OBS: per-scene transition override and hotkey):
 * how it comes on screen when you switch to it live, and the key that
 * switches to it from the studio.
 */

const TYPES: Array<{ id: Transition['type']; label: string; hint: string }> = [
  { id: 'cut', label: 'Cut', hint: 'Instant' }, { id: 'fade', label: 'Fade', hint: 'Cross-fade' },
  { id: 'slide', label: 'Slide', hint: 'Pushes the old one out' }, { id: 'stinger', label: 'Stinger', hint: 'A video plays over the switch' },
];
const KEYS = ['', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)];

export function SceneSettings({ scene, all, onChange, onSavePreset }: { scene: Scene; all: Scene[]; onChange: (patch: Partial<Scene>) => void; onSavePreset?: () => Promise<string | null> }) {
  const [preset, setPreset] = useState<'idle' | 'saving' | 'saved' | string>('idle');
  const t = scene.transition ?? DEFAULT_TRANSITION;
  const setT = (p: Partial<Transition>) => onChange({ transition: { ...t, ...p } });
  const taken = new Map(all.filter((s) => s.id !== scene.id && s.hotkey).map((s) => [s.hotkey!, s.name]));
  return (
    <div>
      <div className="border-b border-[#E3E5E8] px-4 py-3"><p className="text-[14px] font-semibold">Scene settings</p></div>
      <section className="space-y-2 border-b border-[#E3E5E8] px-4 py-4">
        <label className={LABEL}>Name<input key={scene.id} defaultValue={scene.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== scene.name && onChange({ name: e.target.value.trim() })} className={`${FIELD} mt-0.5`} /></label>
      </section>
      <section className="space-y-2 border-b border-[#E3E5E8] px-4 py-4">
        <h3 className="text-[12px] font-semibold">Transition into this scene</h3>
        <div role="radiogroup" aria-label="Transition" className="grid grid-cols-2 gap-1.5">
          {TYPES.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={t.type === x.id} onClick={() => setT({ type: x.id })} className={`rounded-[10px] border px-2 py-1.5 text-left ${t.type === x.id ? 'border-black bg-[#F5F6F7]' : 'border-[#D5D8DC] hover:border-black'}`}>
              <span className="block text-[12px] font-semibold">{x.label}</span><span className="block text-[11px] text-[#6B6F76]">{x.hint}</span>
            </button>
          ))}
        </div>
        {t.type !== 'cut' && <label className={LABEL}>Duration (ms)<input type="number" min={0} max={5000} step={50} value={t.ms} onChange={(e) => e.target.value && setT({ ms: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>}
        {t.type === 'stinger' && (
          <>
            <FilePick want="video" accept="video/mp4,video/webm,video/quicktime,.mov" label={t.src ? 'Replace stinger video' : 'Choose a stinger video'} onFiles={([u]) => setT({ src: u })} />
            <label className={LABEL}>Switch scenes at (ms)<input type="number" min={0} max={10000} step={50} value={t.cutAt} onChange={(e) => e.target.value && setT({ cutAt: Number(e.target.value) })} className={`${FIELD} mt-0.5`} /></label>
            <p className="text-[12px] text-[#6B6F76]">Set the duration to the clip’s length and the switch point to when it covers the screen. WebM with transparency works.</p>
          </>
        )}
      </section>
      <section className="space-y-2 px-4 py-4">
        <h3 className="text-[12px] font-semibold">Hotkey</h3>
        <label className={LABEL}>Switch to this scene in the studio with
          <select value={scene.hotkey ?? ''} onChange={(e) => onChange({ hotkey: e.target.value })} className={`${FIELD} mt-0.5`}>
            {KEYS.map((k) => <option key={k} value={k}>{k ? `${k}${taken.has(k) ? ` (now ${taken.get(k)})` : ''}` : 'No hotkey'}</option>)}
          </select>
        </label>
        {scene.hotkey && taken.has(scene.hotkey) && <p className="text-[12px] text-[#C42A14]">{scene.hotkey} is also set for {taken.get(scene.hotkey)}. Pick another key.</p>}
      </section>
      {onSavePreset && (
        <section className="space-y-2 border-t border-[#E3E5E8] px-4 py-4">
          <h3 className="text-[12px] font-semibold">Preset</h3>
          <p className="text-[12px] leading-snug text-[#6B6F76]">Save this scene to reuse it in any setup. It appears under “Yours” when you add scenes.</p>
          <button type="button" disabled={preset === 'saving'} onClick={() => { setPreset('saving'); void onSavePreset().then((err) => setPreset(err ?? 'saved')); }}
            className="w-full rounded-full border-[1.5px] border-black px-3 py-1.5 text-[13px] font-medium hover:bg-black hover:text-white disabled:opacity-40">{preset === 'saving' ? 'Saving…' : 'Save as preset'}</button>
          {preset === 'saved' && <p role="status" className="text-[12px] text-[#4A4E55]">Saved to your presets.</p>}
          {preset !== 'idle' && preset !== 'saving' && preset !== 'saved' && <p role="alert" className="text-[12px] text-[#C42A14]">{preset}</p>}
        </section>
      )}
    </div>
  );
}
