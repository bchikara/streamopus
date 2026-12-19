'use client';

import { createContext, memo, useContext } from 'react';
import { NOTE_CHARS, NOTE_FILL, NOTE_SIZE, NOTE_TEXT_SIZE, PAGE_H, PAGE_W, isShape, isStroke, pageOf, wrapRows, type BoardDoc, type Box, type Item, type Page } from '@/lib/stage/whiteboardDoc';
import { arrowHead, HL_ALPHA } from '@/lib/stage/whiteboardRender';
import { pathOf } from '@/lib/stage/annotation';

/**
 * A whiteboard page drawn as SVG in page units (lib/stage/whiteboardDoc.ts),
 * scaled to its box: the studio's board, the stream renderer, the scene
 * source and the Library all draw through this, so the board looks the same
 * everywhere. The page is white (FigJam, Miro and Zoom Whiteboard all default
 * to a white page). Strokes reuse the annotation path builder.
 */

export interface BoardShift { ids: ReadonlySet<string>; dx: number; dy: number }

/** The board a renderer shows (studio: the live copy; stream renderer: its feed). Absent outside those. */
export const BoardContext = createContext<BoardDoc | null>(null);
export const useBoardDoc = (): BoardDoc | null => useContext(BoardContext);

const ItemView = memo(function ItemView({ it }: { it: Item }) {
  if (isStroke(it)) {
    return <path d={pathOf(it.pts, 1, 1)} fill="none" stroke={it.c} strokeWidth={it.w} strokeLinecap="round" strokeLinejoin="round" opacity={it.k === 'hl' ? HL_ALPHA : 1} />;
  }
  if (isShape(it)) {
    const common = { fill: 'none', stroke: it.c, strokeWidth: it.w, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
    if (it.k === 'rect') return <rect x={Math.min(it.x1, it.x2)} y={Math.min(it.y1, it.y2)} width={Math.abs(it.x2 - it.x1)} height={Math.abs(it.y2 - it.y1)} {...common} />;
    if (it.k === 'ellipse') return <ellipse cx={(it.x1 + it.x2) / 2} cy={(it.y1 + it.y2) / 2} rx={Math.abs(it.x2 - it.x1) / 2} ry={Math.abs(it.y2 - it.y1) / 2} {...common} />;
    const h = arrowHead(it.x1, it.y1, it.x2, it.y2, it.w);
    return (
      <g {...common}>
        <line x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} />
        {it.k === 'arrow' && <polyline points={h.join(' ')} />}
      </g>
    );
  }
  if (it.k === 'text') {
    return (
      <text x={it.x} y={it.y} fill={it.c} fontSize={it.s} fontWeight={600} fontFamily="Inter, system-ui, sans-serif" dominantBaseline="hanging">
        {/* A space after each row but the last, so the rows read as the words typed (not "Ask aboutpricing"). */}
        {it.text.split('\n').map((line, i, all) => <tspan key={i} x={it.x} dy={i ? it.s * 1.25 : 0}>{(line || ' ') + (i < all.length - 1 ? ' ' : '')}</tspan>)}
      </text>
    );
  }
  return (
    <g>
      <rect x={it.x} y={it.y + 4} width={NOTE_SIZE} height={NOTE_SIZE} fill="rgba(0,0,0,0.12)" />
      <rect x={it.x} y={it.y} width={NOTE_SIZE} height={NOTE_SIZE} fill={NOTE_FILL} />
      <text x={it.x + 16} y={it.y + 16} fill="#000000" fontSize={NOTE_TEXT_SIZE} fontWeight={500} fontFamily="Inter, system-ui, sans-serif" dominantBaseline="hanging">
        {wrapRows(it.text, NOTE_CHARS).slice(0, 7).map((row, i) => <tspan key={i} x={it.x + 16} dy={i ? NOTE_TEXT_SIZE * 1.25 : 0}>{(row.text || ' ') + row.join}</tspan>)}
      </text>
    </g>
  );
});

interface Props {
  page: Page | undefined;
  /** Drawn on top: what is being drawn right now and not yet on the board. */
  extra?: Item[];
  /** Not drawn (items the eraser is passing over). */
  hidden?: ReadonlySet<string>;
  /** Items being dragged, drawn moved. */
  shift?: BoardShift | null;
  /** The selection outline. */
  selected?: Box | null;
  label?: string;
}

export function BoardView({ page, extra = [], hidden, shift, selected, label = 'Whiteboard' }: Props) {
  const items = (page?.items ?? []).filter((it) => !hidden?.has(it.id));
  return (
    <svg viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} className="block h-full w-full bg-white" role="img" aria-label={label} data-testid="board-view" data-items={items.length}>
      <rect width={PAGE_W} height={PAGE_H} fill="#FFFFFF" />
      {items.map((it) => (
        shift?.ids.has(it.id)
          ? <g key={it.id} transform={`translate(${shift.dx} ${shift.dy})`}><ItemView it={it} /></g>
          : <ItemView key={it.id} it={it} />
      ))}
      {extra.map((it) => <ItemView key={`x-${it.id}`} it={it} />)}
      {selected && (
        <rect x={selected.x - 8 + (shift?.dx ?? 0)} y={selected.y - 8 + (shift?.dy ?? 0)} width={selected.w + 16} height={selected.h + 16} fill="none" stroke="#000000" strokeWidth={2} strokeDasharray="8 6" />
      )}
    </svg>
  );
}

/** The whiteboard as a scene source: the board's current page, or a blank page with its name while none is shared. */
export function BoardWidget() {
  const doc = useBoardDoc();
  if (!doc) {
    return (
      <div className="grid h-full w-full place-items-center bg-white text-black" style={{ fontSize: '2.4cqw', fontWeight: 600 }}>Whiteboard</div>
    );
  }
  return <BoardView page={pageOf(doc)} />;
}
