'use client';

import { useMemo } from 'react';
import { editedSpans } from '@/lib/edit/assist';
import type { Editor } from '../editor';
import { PAD_X, TRACK_TOP } from '../timeline/geometry';
import { useAssistPreview } from './preview';

/**
 * The assistant's proposals drawn on the timeline before anything is applied
 * (Cursor / Copilot "review the diff first"): what a chosen cut would remove
 * is hatched red over the clips, a proposed clip is outlined lime. Pointer
 * events pass through; the edit is untouched until Apply in the panel.
 */
export function AssistMarks({ editor, pps, trackH, from, to }: { editor: Editor; pps: number; trackH: number; from: number; to: number }) {
  const preview = useAssistPreview();
  const doc = editor.store.doc;
  const cuts = useMemo(() => editedSpans(doc, preview.cuts), [doc, preview.cuts]);
  const clips = useMemo(() => editedSpans(doc, preview.clips), [doc, preview.clips]);
  if (!cuts.length && !clips.length) return null;
  const box = (r: { start: number; end: number }) => ({ left: PAD_X + r.start * pps, width: Math.max(2, (r.end - r.start) * pps), top: TRACK_TOP, height: trackH });
  const shown = (r: { start: number; end: number }) => PAD_X + r.end * pps >= from && PAD_X + r.start * pps <= to;
  return (
    <>
      {clips.filter(shown).map((r) => (
        <div key={`clip-${r.start}`} aria-hidden data-testid="assist-clip-preview" className="pointer-events-none absolute z-[5] rounded-[4px] border-2 border-black bg-[#C7F000]/25" style={box(r)} />
      ))}
      {cuts.filter(shown).map((r) => (
        <div key={`cut-${r.start}`} aria-hidden data-testid="assist-cut-preview" className="pointer-events-none absolute z-[5] border-x-2 border-[#FF3B1F]"
          style={{ ...box(r), background: 'repeating-linear-gradient(135deg, rgba(255,59,31,0.35) 0 6px, rgba(255,59,31,0.12) 6px 12px)' }} />
      ))}
    </>
  );
}
