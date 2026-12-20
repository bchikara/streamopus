'use client';

import { ArrowUpRight, PenLine, Pencil, Square, Undo2 } from 'lucide-react';
import { COLOURS, TOOLS, draw, useDraw, type AnnotationColour, type AnnotationTool } from '@/lib/review/annotations';
import { FOCUS } from '../ui';

/**
 * The drawing tools in the comment box (Frame.io: the pencil next to the
 * comment field opens arrow, box and freehand with a colour row and undo).
 * "Draw" pauses on the frame the comment is at and turns the frame into a
 * canvas; the drawing goes with the comment when it is sent.
 */

const ICONS: Record<AnnotationTool, typeof Square> = { arrow: ArrowUpRight, box: Square, pen: PenLine };

export function DrawTools({ onStart }: { onStart: () => void }) {
  const d = useDraw();
  const pill = `grid h-7 w-7 place-items-center rounded-full ${FOCUS}`;
  if (!d.drawing) {
    return (
      <button type="button" data-testid="draw-start" onClick={() => { onStart(); draw.start(); }}
        className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8] hover:ring-black ${FOCUS}`}>
        <Pencil size={11} aria-hidden /> Draw{d.shapes.length ? ` (${d.shapes.length})` : ''}
      </button>
    );
  }
  return (
    <div role="toolbar" aria-label="Drawing tools" data-testid="draw-tools" className="flex flex-wrap items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-1.5 py-1">
      {TOOLS.map((t) => {
        const Icon = ICONS[t.id];
        return <button key={t.id} type="button" aria-label={t.label} aria-pressed={d.tool === t.id} data-testid={`draw-tool-${t.id}`} onClick={() => draw.tool(t.id)} className={`${pill} ${d.tool === t.id ? 'bg-black text-white' : 'hover:bg-[#F1F2F4]'}`}><Icon size={13} aria-hidden /></button>;
      })}
      <span className="mx-0.5 h-4 w-px bg-[#E3E5E8]" aria-hidden />
      {(Object.keys(COLOURS) as AnnotationColour[]).map((c) => (
        <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={d.colour === c} onClick={() => draw.colour(c)}
          className={`h-5 w-5 rounded-full border border-black ${d.colour === c ? 'ring-2 ring-black ring-offset-1' : ''} ${FOCUS}`} style={{ background: COLOURS[c] }} />
      ))}
      <span className="mx-0.5 h-4 w-px bg-[#E3E5E8]" aria-hidden />
      <button type="button" aria-label="Undo the last shape" data-testid="draw-undo" disabled={!d.shapes.length} onClick={() => draw.undo()} className={`${pill} hover:bg-[#F1F2F4] disabled:opacity-40`}><Undo2 size={13} aria-hidden /></button>
      <button type="button" data-testid="draw-done" onClick={() => draw.stop()} className={`rounded-full bg-black px-2.5 py-1 text-[12px] font-medium text-white ${FOCUS}`}>Done</button>
    </div>
  );
}
