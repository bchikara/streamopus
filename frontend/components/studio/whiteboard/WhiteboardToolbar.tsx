'use client';

import {
  ChevronLeft, ChevronRight, Circle, Download, Eraser, Highlighter, Minimize2, Minus, MousePointer2, MoveUpRight, Pen, Plus, Redo2, Square,
  StickyNote, Trash2, Type, Undo2, type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { FOCUS, MENU, MENU_ITEM } from '@/components/tape/ui';
import type { BoardTool } from './useBoardPointer';

/**
 * The whiteboard's tools in one light bar above the page (FigJam's and Zoom
 * Whiteboard's tool row: pick a tool, pick a colour, draw). The selected tool
 * is a black pill like every side list in Cue; colours come from the brand
 * kit plus black and white. People who may only watch see the page controls
 * they may use and a line saying so.
 */

const TOOLS: ReadonlyArray<{ id: BoardTool; label: string; Icon: LucideIcon; key: string }> = [
  { id: 'select', label: 'Select and move', Icon: MousePointer2, key: 'V' },
  { id: 'pen', label: 'Pen', Icon: Pen, key: 'P' },
  { id: 'hl', label: 'Highlighter', Icon: Highlighter, key: 'H' },
  { id: 'line', label: 'Line', Icon: Minus, key: 'L' },
  { id: 'arrow', label: 'Arrow', Icon: MoveUpRight, key: 'A' },
  { id: 'rect', label: 'Rectangle', Icon: Square, key: 'R' },
  { id: 'ellipse', label: 'Ellipse', Icon: Circle, key: 'O' },
  { id: 'text', label: 'Text', Icon: Type, key: 'T' },
  { id: 'note', label: 'Sticky note', Icon: StickyNote, key: 'N' },
  { id: 'eraser', label: 'Eraser', Icon: Eraser, key: 'E' },
];
export const TOOL_KEYS: Record<string, BoardTool> = Object.fromEntries(TOOLS.map((t) => [t.key.toLowerCase(), t.id]));

const ICON_BTN = `grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-black hover:bg-[#F6F7F8] disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
const GROUP = 'flex items-center gap-0.5 rounded-[14px] border-[1.5px] border-black bg-white p-1';

export interface ToolbarProps {
  canDraw: boolean;
  canRun: boolean;
  canClear: boolean;
  tool: BoardTool;
  onTool: (t: BoardTool) => void;
  colors: string[];
  color: string;
  onColor: (c: string) => void;
  history: { undo: number; redo: number };
  onUndo: () => void;
  onRedo: () => void;
  page: { index: number; count: number };
  onPage: (dir: -1 | 1) => void;
  onAddPage: () => void;
  onClear: () => void;
  onExport: (what: 'png' | 'pdf') => void;
  onHide: () => void;
}

function Btn({ label, Icon, onClick, pressed, disabled, testId }: { label: string; Icon: LucideIcon; onClick: () => void; pressed?: boolean; disabled?: boolean; testId?: string }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick} data-testid={testId} className={ICON_BTN}>
      <Icon size={17} aria-hidden />
    </button>
  );
}

function ExportMenu({ onExport }: { onExport: (what: 'png' | 'pdf') => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <Btn label="Download" Icon={Download} onClick={() => setOpen((o) => !o)} pressed={open} testId="board-export" />
      {open && (
        <div role="menu" className={`${MENU} absolute right-0 top-11 z-30 w-56`}>
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => { setOpen(false); onExport('png'); }}>This page as PNG</button>
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => { setOpen(false); onExport('pdf'); }}>All pages as PDF</button>
        </div>
      )}
    </div>
  );
}

function DrawTools(p: ToolbarProps) {
  return (
    <>
      <div className={GROUP} role="toolbar" aria-label="Tools">
        {TOOLS.map((t) => <Btn key={t.id} label={`${t.label} (${t.key})`} Icon={t.Icon} pressed={p.tool === t.id} onClick={() => p.onTool(t.id)} testId={`board-tool-${t.id}`} />)}
      </div>
      <div className={GROUP} role="radiogroup" aria-label="Colour">
        {p.colors.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={p.color === c} aria-label={`Colour ${c}`} title={c} onClick={() => p.onColor(c)}
            className={`grid h-9 w-9 place-items-center rounded-[10px] aria-checked:bg-black ${FOCUS}`}>
            <span className="h-5 w-5 rounded-full border-[1.5px] border-black" style={{ background: c }} />
          </button>
        ))}
      </div>
      <div className={GROUP}>
        <Btn label="Undo (Ctrl+Z)" Icon={Undo2} onClick={p.onUndo} disabled={!p.history.undo} testId="board-undo" />
        <Btn label="Redo (Ctrl+Shift+Z)" Icon={Redo2} onClick={p.onRedo} disabled={!p.history.redo} testId="board-redo" />
      </div>
    </>
  );
}

export function WhiteboardToolbar(p: ToolbarProps) {
  const { index, count } = p.page;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="board-toolbar">
      {p.canDraw ? <DrawTools {...p} /> : <p className="rounded-full bg-white px-3 py-1.5 text-[13px] text-[#4A4E55] ring-1 ring-[#E3E5E8]">You can watch. The host can let you draw.</p>}
      <div className="ml-auto flex items-center gap-2">
        <div className={GROUP} aria-label="Pages">
          <Btn label="Previous page" Icon={ChevronLeft} onClick={() => p.onPage(-1)} disabled={!p.canRun || index <= 0} testId="board-prev" />
          <span className="min-w-[44px] text-center text-[13px] font-medium tabular-nums" data-testid="board-page">{index + 1} / {count}</span>
          <Btn label="Next page" Icon={ChevronRight} onClick={() => p.onPage(1)} disabled={!p.canRun || index >= count - 1} testId="board-next" />
          {p.canRun && <Btn label="Add a page" Icon={Plus} onClick={p.onAddPage} testId="board-add-page" />}
        </div>
        <div className={GROUP}>
          <ExportMenu onExport={p.onExport} />
          {p.canClear && <Btn label="Clear this page" Icon={Trash2} onClick={p.onClear} testId="board-clear" />}
          <Btn label="Hide the whiteboard" Icon={Minimize2} onClick={p.onHide} testId="board-hide" />
        </div>
      </div>
    </div>
  );
}
