'use client';

import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { PenLine } from 'lucide-react';
import { BoardContext, BoardView } from '@/components/stage/BoardView';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { pageOf, PAGE_H, PAGE_W, type BoardDoc, type BoardOp, type Item } from '@/lib/stage/whiteboardDoc';
import { downloadPdf, downloadPng } from '@/lib/stage/whiteboardRender';
import { logger } from '@/lib/logger';
import { TEXT_SIZE, useBoardPointer, type BoardTool, type TextEdit } from './useBoardPointer';
import { TOOL_KEYS, WhiteboardToolbar } from './WhiteboardToolbar';
import { newCid, useBoardSnap, useWhiteboard, type BoardHandle, type BoardStore, type Whiteboard } from './useWhiteboard';

/**
 * The shared whiteboard over the stage while the host has it open (Zoom
 * Whiteboard and Teams' whiteboard take the stage the same way; FigJam's
 * tools and shortcuts). Everyone in the studio sees it; who may draw is the
 * server's call. Anyone can tuck it away for themselves (Hide) and bring it
 * back from the pill; it stays open for everyone else.
 */

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

function useBoardKeys(board: Whiteboard, onTool: (t: BoardTool) => void, removeSelected: () => void) {
  const live = useRef({ board, onTool, removeSelected });
  live.current = { board, onTool, removeSelected };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || !live.current.board.canDraw) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? live.current.board.redo() : live.current.board.undo(); }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); return live.current.board.redo(); }
      if (e.key === 'Delete' || e.key === 'Backspace') return live.current.removeSelected();
      const tool = !mod && !e.altKey ? TOOL_KEYS[e.key.toLowerCase()] : undefined;
      if (tool) live.current.onTool(tool);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function TextEditor({ edit, onDone }: { edit: TextEdit; onDone: (text: string | null) => void }) {
  const [text, setText] = useState(edit.text);
  const note = edit.kind === 'note';
  return (
    <textarea
      autoFocus
      aria-label={note ? 'Sticky note text' : 'Text'}
      data-testid="board-text-editor"
      value={text}
      maxLength={500}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onDone(text)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); onDone(null); }
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onDone(text); }
      }}
      className="absolute z-20 resize-none rounded-[6px] border-[1.5px] border-black bg-white/95 p-1 text-[14px] leading-snug text-black outline-none focus-visible:shadow-[0_0_0_3px_#C7F000]"
      style={{ left: `${(edit.x / PAGE_W) * 100}%`, top: `${(edit.y / PAGE_H) * 100}%`, width: note ? '14%' : '30%', minHeight: '3.5em', background: note ? '#FFF3A3' : undefined }}
    />
  );
}

/** The op a finished text or note edit makes, or null when nothing changes. */
function editOp(e: TextEdit, text: string, p: string): BoardOp | null {
  if (e.id) return text !== e.text ? { t: 'text', p, id: e.id, text } : null;
  if (e.kind === 'text' && !text.trim()) return null;
  const item: Item = e.kind === 'note'
    ? { id: newCid(), by: '', k: 'note', c: e.color, x: e.x, y: e.y, text }
    : { id: newCid(), by: '', k: 'text', c: e.color, x: e.x, y: e.y, s: TEXT_SIZE, text };
  return { t: 'add', p, item };
}

function exportBoard(doc: BoardDoc, what: 'png' | 'pdf', title: string): void {
  const name = `${title.replace(/[^\w -]+/g, '').trim() || 'Whiteboard'} whiteboard`;
  const page = pageOf(doc);
  const index = doc.pages.findIndex((x) => x.id === doc.page);
  const job = what === 'png' && page ? downloadPng(page, `${name} page ${index + 1}.png`) : downloadPdf(doc.pages, `${name}.pdf`);
  void job.catch((error: unknown) => logger.warn('Whiteboard download failed', error));
}

interface Props { handle: BoardHandle; colors: string[]; title: string }

/** The board's doc for BoardView inside the program's scenes. Only this provider and its readers re-render per stroke. */
export function BoardDocProvider({ store, children }: { store: BoardStore; children: ReactNode }) {
  const { doc } = useBoardSnap(store);
  return <BoardContext.Provider value={doc}>{children}</BoardContext.Provider>;
}

/** Reads the board store itself (useWhiteboard), so a stroke re-renders this and not the studio around it. */
export const WhiteboardStage = memo(function WhiteboardStage({ handle, colors, title }: Props) {
  const board = useWhiteboard(handle);
  return <BoardOnStage board={board} colors={colors} title={title} />;
});

function BoardOnStage({ board, colors, title }: { board: Whiteboard; colors: string[]; title: string }) {
  const { doc } = board;
  const [hidden, setHidden] = useState(false);
  const [tool, setTool] = useState<BoardTool>('pen');
  const [color, setColor] = useState(colors[0] ?? '#000000');
  const [edit, setEdit] = useState<TextEdit | null>(null);
  const page = pageOf(doc);
  const index = doc.pages.findIndex((x) => x.id === doc.page);
  const ptr = useBoardPointer({ page, tool, color, queue: board.queue, onEdit: setEdit });
  useBoardKeys(board, setTool, ptr.removeSelected);
  useEffect(() => { if (doc.open) setHidden(false); }, [doc.open]);

  if (!doc.open) return null;
  if (hidden) {
    return (
      <div className="absolute left-3 top-3 z-30">
        <button type="button" onClick={() => setHidden(false)} data-testid="board-show" className={`${BTN_SECONDARY} !py-1.5 !text-[13px]`}><PenLine size={14} aria-hidden /> Whiteboard is open · Show</button>
      </div>
    );
  }

  const finishEdit = (text: string | null) => {
    const e = edit;
    setEdit(null);
    const op = e && page && text !== null ? editOp(e, text, page.id) : null;
    if (op) board.queue(op);
  };

  return (
    <section aria-label="Whiteboard" data-testid="whiteboard-stage" className="absolute inset-0 z-30 flex flex-col gap-2 rounded-[20px] bg-[#F6F7F8] p-2">
      <WhiteboardToolbar
        canDraw={board.canDraw} canRun={board.canRun} canClear={board.canClear}
        tool={tool} onTool={(t) => { setTool(t); ptr.clearSelection(); }} colors={colors} color={color} onColor={setColor}
        history={board.history} onUndo={board.undo} onRedo={board.redo}
        page={{ index: Math.max(0, index), count: doc.pages.length }}
        onPage={(dir) => { const next = doc.pages[index + dir]; if (next) board.queue({ t: 'page:go', p: next.id }); }}
        onAddPage={() => board.queue({ t: 'page:add', id: newCid() })}
        onClear={() => page && board.queue({ t: 'clear', p: page.id })}
        onExport={(what) => exportBoard(doc, what, title)}
        onHide={() => setHidden(true)}
      />
      {board.notice && <p role="status" className="self-start rounded-[12px] bg-white px-3 py-1.5 text-[13px] ring-1 ring-[#E3E5E8]">{board.notice}</p>}
      <div className="grid min-h-0 flex-1 place-items-center" style={{ containerType: 'size' }}>
        <div className="relative overflow-hidden rounded-[12px] border-2 border-black bg-white shadow-[0_4px_0_0_#000]" style={{ width: 'min(100cqw, calc(100cqh * 16 / 9))', aspectRatio: '16 / 9' }}>
          <BoardView page={page} extra={ptr.draft ? [ptr.draft] : []} hidden={ptr.erasing} shift={ptr.shift} selected={ptr.box} />
          {board.canDraw && (
            <div
              role="application"
              aria-label="Whiteboard page. Draw with the chosen tool."
              data-testid="board-surface"
              className="absolute inset-0 touch-none"
              style={{ cursor: tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair' }}
              onPointerDown={ptr.onDown} onPointerMove={ptr.onMove} onPointerUp={ptr.onUp} onPointerCancel={ptr.onUp} onDoubleClick={ptr.onDouble}
            />
          )}
          {edit && <TextEditor key={`${edit.x}-${edit.y}-${edit.id}`} edit={edit} onDone={finishEdit} />}
        </div>
      </div>
    </section>
  );
}
