'use client';

import { useMemo, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { SceneRenderer, type StageTile } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import { IMPORT_SLOT_LABEL, importedBrand, importedScenes, type PackVersion } from '@/lib/packs/imported';
import { BTN_PRIMARY, FOCUS, SEGMENT, SEGMENTED } from '../../ui';

/**
 * An imported pack up close before it is used: the same pattern as the
 * built-in packs' preview (Keynote and Google Slides theme chooser,
 * Streamlabs' theme page), but the screens are the pack's own code running
 * live in the sandboxed pack frame. Only the chosen screen runs (one frame at
 * a time); the scene list switches it.
 */

const TILES: StageTile[] = [{ key: 'h', name: 'You', stream: null, cameraOn: false, host: true }];

function SampleGame() {
  return <span aria-hidden className="absolute inset-0" style={{ background: 'linear-gradient(180deg, #3E5C76 0%, #9DB4C0 48%, #6B705C 49%, #3F4238 100%)' }} />;
}

export function ImportedPreview({ version, onBack, onUse, busy }: { version: PackVersion; onBack: () => void; onUse: (palette: string) => void; busy: boolean }) {
  const m = version.manifest;
  const [palette, setPalette] = useState(m.palettes[0] ?? '');
  const [index, setIndex] = useState(0);
  const scenes = useMemo(() => importedScenes(version, palette), [version, palette]);
  const brand = useMemo(() => ({ ...importedBrand(version) }), [version]);
  const scene = scenes[index] ?? scenes[0];
  const overlay = scene?.layers.some((l) => l.type === 'theme' && l.props.overlay);
  if (!scene) return null;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]" data-imported-preview>
      <div>
        <button type="button" onClick={onBack} className={`mb-3 inline-flex items-center gap-1.5 text-[14px] font-semibold ${FOCUS}`}><ArrowLeft size={15} aria-hidden /> All starting points</button>
        <div className="relative overflow-hidden rounded-[16px] border-2 border-black" aria-label={`${m.name}: ${scene.name}`} role="img">
          {overlay && <SampleGame />}
          <SceneRenderer tiles={TILES} scene={scene} scenes={scenes} mode="live" asset={assetUrl} brand={brand} transparent={overlay} />
        </div>
        <div role="radiogroup" aria-label="Scenes in this pack" className={`mt-3 w-fit max-w-full flex-wrap ${SEGMENTED}`}>
          {scenes.map((s, i) => <button key={s.id} type="button" role="radio" aria-checked={i === index} onClick={() => setIndex(i)} className={SEGMENT}>{s.name}</button>)}
        </div>
      </div>
      <div className="space-y-4">
        <div>
          <h3 className="font-tape-display text-[28px] font-medium leading-tight">{m.name}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-[14px] text-[#4A4E55]"><span className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[11px] font-semibold text-black">Private</span> Version {version.version}, imported</p>
          <p className="mt-1 text-[13px] text-[#6B6F76]">{Object.keys(m.slots).map((s) => IMPORT_SLOT_LABEL[s as keyof typeof IMPORT_SLOT_LABEL]).join(' · ')}{m.stinger ? ' · stinger' : ''}</p>
        </div>
        {m.palettes.length > 1 && (
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-semibold">Colours</legend>
            <div role="radiogroup" aria-label="Colours" className="flex flex-wrap gap-1.5">
              {m.palettes.map((p) => <button key={p} type="button" role="radio" aria-checked={palette === p} onClick={() => setPalette(p)} className={`rounded-full border-[1.5px] border-black px-3 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`}>{p.replace(/-/g, ' ')}</button>)}
            </div>
          </fieldset>
        )}
        <p className="text-[13px] text-[#4A4E55]">Makes a new setup with these scenes. The pack&apos;s code runs isolated on every screen, with no internet. The setup keeps this version until you update it.</p>
        <button type="button" disabled={busy} onClick={() => onUse(palette)} className={`${BTN_PRIMARY} w-full`}>{busy ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Making your setup</> : <>Use {m.name}</>}</button>
        {m.legal && <p className="text-[12px] leading-relaxed text-[#6B6F76]">{m.legal}</p>}
      </div>
    </div>
  );
}
