'use client';

import { useEffect, useRef, useState } from 'react';
import { Palette, Plus, RotateCcw } from 'lucide-react';
import { BUILTIN_LOOKS, MAX_CUBE_BYTES } from '@/lib/edit/looks';
import { listLooks, uploadLook, type ImportedLook } from '@/lib/edit/looksApi';
import { colourNeutral, NEUTRAL_LOOK, type CameraLook } from '@/lib/video/cameraLook';
import { BTN_SECONDARY, FOCUS } from '@/components/tape/ui';

/**
 * Colour, look and touch up for the live camera (vfx-filters-luts-beauty), inside "Visual effects".
 * Patterns: OBS's Color Correction filter (a few sliders, each back to 0 at a click, applied live on the
 * source); DaVinci Resolve's LUT browser and Premiere's Creative looks (named looks first, your own .cube
 * files next to them, an Intensity under the chosen one); Zoom's "Touch up my appearance" (one slider,
 * off by default). Everything previews live in the big picture beside it and is remembered for this
 * camera on this device. Not a modal of its own and nothing blocks: an import that is refused says why
 * in one line under the button.
 */

const pct = (v: number) => `${Math.round(v * 100)}`;

interface Props {
  look: CameraLook;
  onChange: (look: CameraLook) => void;
}

export function CameraLookSection({ look, onChange }: Props) {
  const [imported, setImported] = useState<ImportedLook[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    // Your imported looks need an account; a guest simply sees the built-ins.
    void listLooks().then((rows) => { if (alive && rows) setImported(rows); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const set = (patch: Partial<CameraLook>) => onChange({ ...look, ...patch });

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!/\.cube$/i.test(file.name)) { setError('Choose a .cube file.'); return; }
    if (file.size > MAX_CUBE_BYTES) { setError('LUT files can be up to 16 MB.'); return; }
    setBusy(true);
    const r = await uploadLook(file);
    setBusy(false);
    if (!r.look) { setError(r.message ?? 'Could not import that look.'); return; }
    const added = r.look;
    setImported((rows) => [added, ...rows]);
    set({ lookId: added.id, lookAmount: added.forLog ? 0.5 : 1 });
  };

  const choices = [...BUILTIN_LOOKS.map((l) => ({ id: l.id, name: l.name })), ...imported.map((l) => ({ id: l.id, name: l.name }))];

  return (
    <section aria-labelledby="camera-look-title">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Palette className="h-4 w-4" aria-hidden="true" />
          <h3 id="camera-look-title" className="text-[15px] font-semibold">Colour and look</h3>
        </div>
        {!(colourNeutral(look) && look.smooth === 0) && (
          <button type="button" onClick={() => onChange({ ...NEUTRAL_LOOK, frame: look.frame })} className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[13px] text-[#4A4E55] hover:text-black ${FOCUS}`}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset
          </button>
        )}
      </div>

      <div className="space-y-3">
        <LookSlider label="Brightness" value={look.brightness} min={-1} onChange={(v) => set({ brightness: v })} />
        <LookSlider label="Contrast" value={look.contrast} min={-1} onChange={(v) => set({ contrast: v })} />
        <LookSlider label="Warmth" value={look.warmth} min={-1} onChange={(v) => set({ warmth: v })} />
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Look">
        <LookChip name="None" on={!look.lookId} onClick={() => set({ lookId: null })} />
        {choices.map((c) => <LookChip key={c.id} name={c.name} on={look.lookId === c.id} onClick={() => set({ lookId: c.id, lookAmount: look.lookId === c.id ? look.lookAmount : 1 })} />)}
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {busy ? 'Importing' : 'Import .cube'}
        </button>
        <input ref={input} type="file" accept=".cube" className="hidden" aria-label="Import a .cube look" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {error && <p role="alert" className="mt-2 text-[13px] text-[#FF3B1F]">{error}</p>}
      {look.lookId && (
        <div className="mt-3"><LookSlider label="Intensity" value={look.lookAmount} min={0} onChange={(v) => set({ lookAmount: v })} /></div>
      )}

      <div className="mt-4">
        <LookSlider label="Touch up" hint="Softens skin, keeps eyes and edges sharp" value={look.smooth} min={0} onChange={(v) => set({ smooth: v })} />
      </div>
    </section>
  );
}

function LookChip({ name, on, onClick }: { name: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button" role="radio" aria-checked={on} onClick={onClick}
      className={`max-w-[160px] truncate rounded-full border-[1.5px] px-3 py-1 text-[13px] font-medium ${FOCUS} ${on ? 'border-black bg-black text-white' : 'border-black/15 bg-white text-black hover:border-black'}`}
    >
      {name}
    </button>
  );
}

function LookSlider({ label, hint, value, min, onChange }: { label: string; hint?: string; value: number; min: number; onChange: (v: number) => void }) {
  const fill = ((value - min) / (1 - min)) * 100;
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline justify-between">
        <span className="text-[13px] font-medium">{label}</span>
        <span className="text-[12px] text-[#4A4E55]">{hint ?? pct(value)}</span>
      </span>
      <input
        type="range" min={min} max={1} step={0.01} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(min < 0 ? 0 : min)}
        aria-valuetext={pct(value)}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full accent-black"
        style={{ background: `linear-gradient(to right, #C7F000 ${fill}%, #E3E5E8 ${fill}%)` }}
      />
    </label>
  );
}
