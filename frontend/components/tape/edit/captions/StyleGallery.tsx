'use client';

import { useEffect, useMemo, useState } from 'react';
import { CAPTION_PRESETS, type CaptionLook } from '@/lib/edit/captionLook';
import { buildCues, cueAt } from '@/lib/edit/captions';
import type { Brand } from '@/lib/stage/brand';
import { CARD_PICK } from '@/components/tape/ui';
import { CaptionText } from './CaptionText';

/**
 * The preset gallery: every style shown moving on a sample line, the way
 * Submagic, CapCut and Riverside show caption templates (a live swatch says
 * more than a name). Clicking one applies it; the chosen one is outlined.
 */

const SAMPLE = 'Captions people actually read'.split(' ');
const STEP = 0.36;
const PERIOD = SAMPLE.length * STEP + 0.9;
const SAMPLE_WORDS = SAMPLE.map((text, i) => ({ start: i * STEP, end: i * STEP + STEP - 0.04, text }));

/** A looping clock for the swatches (still when the person prefers less motion). */
function useLoopClock(): number {
  const [t, setT] = useState(0.9);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let last = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      if (now - last > 33) { last = now; setT(((now - t0) / 1000) % PERIOD); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return t;
}

export function Swatch({ look, t, brand }: { look: CaptionLook; t: number; brand: Brand }) {
  const shown = useMemo(() => ({ ...look, place: 'middle' as const, y: { landscape: 50 } }), [look]);
  const cues = useMemo(() => buildCues(SAMPLE_WORDS, [{ start: 0, end: PERIOD }], { on: true, style: 'custom', look: shown }, 'landscape'), [shown]);
  const cue = cueAt(cues, Math.min(t, cues[cues.length - 1]?.end - 0.01)) ?? cues[0];
  return (
    <div aria-hidden className="relative aspect-video overflow-hidden rounded-[12px] bg-[radial-gradient(circle_at_30%_20%,#3a3f47,#121316)]" style={{ containerType: 'inline-size' }}>
      {cue && <CaptionText cue={cue} look={shown} format="landscape" t={t} brand={brand} />}
    </div>
  );
}

export interface GalleryItem { id: string; name: string; look: CaptionLook; onDelete?: () => void }

export function StyleGallery({ items, chosen, brand, onPick, label }: { items: GalleryItem[]; chosen: string | null; brand: Brand; onPick: (item: GalleryItem) => void; label: string }) {
  const t = useLoopClock();
  return (
    <div role="group" aria-label={label} className="grid grid-cols-2 gap-2">
      {items.map((item) => (
        <div key={item.id} className="relative">
          <button type="button" aria-pressed={chosen === item.id} data-testid="caption-preset" data-preset={item.id} onClick={() => onPick(item)} className={`${CARD_PICK} w-full !p-1.5 text-left`}>
            <Swatch look={item.look} t={t} brand={brand} />
            <span className="mt-1 block truncate px-1 text-[12px] font-medium">{item.name}</span>
          </button>
          {item.onDelete && (
            <button type="button" onClick={item.onDelete} aria-label={`Delete ${item.name}`} className="absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full border border-black bg-white text-[13px] leading-none hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">×</button>
          )}
        </div>
      ))}
    </div>
  );
}

export const PRESET_ITEMS: GalleryItem[] = CAPTION_PRESETS.map((p) => ({ id: p.id, name: p.name, look: p.look }));
