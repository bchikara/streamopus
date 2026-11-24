'use client';

import { useMemo } from 'react';
import { cueScale, resolveLook, wordStates, type EditCaptions } from '@/lib/edit/captionLook';
import { buildCues, cueAt, type CaptionClipIn, type CaptionWordIn, type Cue } from '@/lib/edit/captions';
import { FONTS, fontsHref, type Brand } from '@/lib/stage/brand';
import type { EditFormat } from '@/lib/edit/doc';
import { CaptionText } from '@/components/tape/edit/captions/CaptionText';

/**
 * Captions in the export, drawn by the preview's own CaptionText from the
 * same cues (lib/edit/captions.ts buildCues on the take's words), so fonts,
 * line breaks, scripts and word animations match the editor by construction.
 * The fonts are the ones CaptionLayer.tsx loads (keep the two in step).
 */

/** `fps`: the export's frame rate (30 when absent), for turning frame numbers into edited time. */
export interface CaptionPayload { settings: EditCaptions; words: CaptionWordIn[]; clips: CaptionClipIn[]; fps?: number }

const NOTO = 'https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;700;900&family=Noto+Sans+JP:wght@400;700;900&display=swap';
const NEEDS_NOTO = /[ऀ-ॿ぀-ヿ一-鿿]/u;
const FPS = 30;

export const cuesOf = (c: CaptionPayload, format: EditFormat): Cue[] => buildCues(c.words, c.clips, c.settings, format);

/**
 * What the caption looks like on each of `count` frames from `from`, as a
 * key: '' with no caption, else the cue and every word's state and the
 * cue's scale. Frames with the same key look the same, so the worker draws
 * them once.
 */
export function captionKeys(cues: Cue[], settings: EditCaptions, from: number, count: number, fps: number = FPS): string[] {
  const look = resolveLook(settings);
  const out: string[] = [];
  for (let f = from; f < from + count; f++) {
    const t = f / fps;
    const cue = cueAt(cues, t);
    if (!cue) { out.push(''); continue; }
    const states = wordStates(cue.lines.flatMap((l) => l.words), t, look.animation);
    const words = states.map((s) => `${s.active ? 'a' : ''}${s.spoken ? 's' : ''}${s.fill.toFixed(3)}/${s.alpha.toFixed(3)}`).join(',');
    out.push(`${cue.id}|${cueScale(cue.start, t, look.animation).toFixed(4)}|${words}`);
  }
  return out;
}

export function ExportCaptions({ captions, cues, format, brand, t }: { captions: CaptionPayload; cues: Cue[]; format: EditFormat; brand: Brand; t: number | null }) {
  const look = resolveLook(captions.settings);
  const href = useMemo(() => fontsHref(brand, (FONTS as readonly string[]).includes(look.font) ? [look.font] : []), [brand, look.font]);
  const noto = useMemo(() => cues.some((c) => NEEDS_NOTO.test(c.text)), [cues]);
  const cue = t === null ? null : cueAt(cues, t);
  return (
    <div data-export-captions="" className="absolute inset-0">
      <link rel="stylesheet" href={href} />
      {noto && <link rel="stylesheet" href={NOTO} />}
      {cue && t !== null && <CaptionText cue={cue} look={look} format={format} t={t} brand={brand} />}
    </div>
  );
}
