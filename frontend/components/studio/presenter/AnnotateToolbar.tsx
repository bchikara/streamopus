'use client';

import { Circle, Eraser, Highlighter, Pencil, Pin, X, Zap } from 'lucide-react';
import { COLORS, type AnnotColor, type PointerTool } from '@/lib/stage/annotation';
import { FOCUS, SEGMENT } from '@/components/tape/ui';

/**
 * Tools for drawing on the program: pen, highlighter, laser, spotlight, the
 * three marker colours, keep marks across slides, clear. One compact white
 * pill like Zoom's annotate bar and Google Slides' pen menu; the chosen tool
 * is the black pill (shared SEGMENT style).
 */

export interface AnnotateTools { tool: PointerTool; color: AnnotColor; keep: boolean }

const TOOLS: ReadonlyArray<{ id: PointerTool; label: string; Icon: typeof Pencil; key: string }> = [
  { id: 'pen', label: 'Pen', Icon: Pencil, key: '1' },
  { id: 'highlighter', label: 'Highlighter', Icon: Highlighter, key: '2' },
  { id: 'laser', label: 'Laser pointer', Icon: Zap, key: '3' },
  { id: 'spotlight', label: 'Spotlight', Icon: Circle, key: '4' },
];
const SWATCHES: ReadonlyArray<{ id: AnnotColor; label: string }> = [
  { id: 'lime', label: 'Lime' }, { id: 'white', label: 'White' }, { id: 'red', label: 'Red' },
];
const ICON_BTN = `grid h-8 w-8 place-items-center rounded-full hover:bg-[#F6F7F8] max-sm:h-11 max-sm:w-11 ${FOCUS}`;

interface Props {
  tools: AnnotateTools;
  onTool: (tool: PointerTool) => void;
  onColor: (color: AnnotColor) => void;
  onKeep: (keep: boolean) => void;
  onClear: () => void;
  onClose?: () => void;
}

export function AnnotateToolbar({ tools, onTool, onColor, onKeep, onClear, onClose }: Props) {
  const marks = tools.tool === 'pen' || tools.tool === 'highlighter';
  return (
    <div role="toolbar" aria-label="Draw on the slides" data-testid="annotate-toolbar" className="flex flex-wrap items-center gap-1 rounded-[22px] border-2 border-black bg-white p-1 text-black shadow-[0_3px_0_0_#000]">
      {TOOLS.map(({ id, label, Icon, key }) => (
        <button key={id} type="button" aria-pressed={tools.tool === id} aria-label={label} title={`${label} (${key})`} onClick={() => onTool(id)} className={`${SEGMENT} !px-2.5`}>
          <Icon size={16} />
        </button>
      ))}
      {marks && <span aria-hidden className="mx-1 h-5 w-px bg-[#E3E5E8]" />}
      {marks && SWATCHES.map((s) => (
        <button key={s.id} type="button" aria-pressed={tools.color === s.id} aria-label={`${s.label} ink`} onClick={() => onColor(s.id)}
          className={`grid h-8 w-8 place-items-center rounded-full aria-pressed:ring-2 aria-pressed:ring-black ${FOCUS}`}>
          <span className="h-4 w-4 rounded-full border-[1.5px] border-black" style={{ background: COLORS[s.id] }} />
        </button>
      ))}
      <span aria-hidden className="mx-1 h-5 w-px bg-[#E3E5E8]" />
      <button type="button" aria-pressed={tools.keep} onClick={() => onKeep(!tools.keep)} title="Keep marks when the slide changes" className={`${SEGMENT} flex items-center gap-1.5 !px-3 !text-[13px]`}>
        <Pin size={14} /> Keep
      </button>
      <button type="button" onClick={onClear} aria-label="Clear marks" title="Clear marks (C)" className={ICON_BTN}><Eraser size={16} /></button>
      {onClose && <button type="button" onClick={onClose} aria-label="Stop drawing" title="Stop drawing (Esc)" className={ICON_BTN}><X size={16} /></button>}
    </div>
  );
}

/** Number keys pick a tool, C clears, Esc stops; ignored while typing. */
export function toolKey(e: KeyboardEvent): PointerTool | 'clear' | 'close' | null {
  const el = e.target as HTMLElement | null;
  if (el?.closest('input, textarea, select, [contenteditable="true"]')) return null;
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const hit = TOOLS.find((t) => t.key === e.key);
  if (hit) return hit.id;
  if (e.key === 'c' || e.key === 'C') return 'clear';
  if (e.key === 'Escape') return 'close';
  return null;
}
