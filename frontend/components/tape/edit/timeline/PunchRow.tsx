'use client';

import { useRef, type PointerEvent } from 'react';
import { editedToSource, spans, type EditDoc } from '@/lib/edit/doc';
import type { EditZoom } from '@/lib/edit/picture';
import { updateZoom } from '@/lib/edit/pictureOps';
import { timecode } from '@/lib/edit/timeline';
import type { Editor } from '../editor';
import { pictureUi } from '../picture/pictureUi';
import { PAD_X, ROW_H } from './geometry';

/**
 * The Zoom row: one card per punch-in (picture/PunchSection.tsx), as Tella shows a punch-in as a
 * card on its timeline: drag it to move it, drag an end to change how long it lasts, click it to
 * open that person's picture settings. Shown only when the edit has punch-ins. Cards sit in
 * EDITED time and are stored against the take, so a cut inside one splits the card.
 */

const BLOCK = 'absolute flex select-none items-center gap-1 overflow-hidden rounded-[6px] border-[1.5px] border-black px-1.5 text-[11px] font-medium leading-none touch-none';
const EDGE = 'absolute inset-y-0 z-[7] w-[8px] cursor-ew-resize touch-none';

/** The edited stretches a punch-in covers (one per kept clip it overlaps). */
export function punchPieces(doc: EditDoc, z: EditZoom): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  for (const s of spans(doc)) {
    const a = Math.max(z.start, s.clip.start);
    const b = Math.min(z.end, s.clip.end);
    if (b - a > 0.001) out.push({ from: s.from + (a - s.clip.start), to: s.from + (b - s.clip.start) });
  }
  return out;
}

/** 1 when the edit has punch-ins (the row is shown), else 0. */
export const punchRows = (doc: EditDoc): number => ((doc.zooms?.length ?? 0) > 0 ? 1 : 0);

type Grab = { id: string; mode: 'move' | 'start' | 'end'; x0: number; from: number; to: number; moved: boolean };

function useDrag(editor: Editor, pps: number) {
  const grab = useRef<Grab | null>(null);
  const { store } = editor;
  const down = (e: PointerEvent<HTMLElement>, z: EditZoom, mode: Grab['mode'], from: number, to: number) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { id: z.id, mode, x0: e.clientX, from, to, moved: false };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const g = grab.current;
    if (!g) return;
    const d = (e.clientX - g.x0) / pps;
    if (Math.abs(e.clientX - g.x0) > 3) g.moved = true;
    if (!g.moved) return;
    const base = store.base();
    const z = base.zooms?.find((x) => x.id === g.id);
    if (!z) return;
    const at = (edited: number) => editedToSource(base, Math.max(0, edited));
    if (g.mode === 'move') { const start = at(g.from + d); store.preview(updateZoom(base, g.id, { start, end: start + (z.end - z.start) })); }
    else if (g.mode === 'start') store.preview(updateZoom(base, g.id, { start: Math.min(at(g.from + d), z.end - 0.1) }));
    else store.preview(updateZoom(base, g.id, { end: Math.max(at(g.to + d - 0.001) + 0.001, z.start + 0.1) }));
  };
  const up = (z: EditZoom) => {
    const g = grab.current;
    grab.current = null;
    if (!g) return;
    if (g.moved) { store.settle(g.mode === 'move' ? 'Moved a punch-in' : 'Changed a punch-in’s length'); return; }
    pictureUi.setOpen(z.person ?? editor.sources.people[0]?.id ?? null);
    editor.show('people');
  };
  return { down, move, up };
}

export function PunchRow({ editor, pps, top, from, to }: { editor: Editor; pps: number; top: number; from: number; to: number }) {
  const doc = editor.store.doc;
  const drag = useDrag(editor, pps);
  const nameOf = (z: EditZoom) => (z.person ? editor.sources.people.find((p) => p.id === z.person)?.name ?? 'Someone' : 'Everyone');
  return (
    <>
      {(doc.zooms ?? []).flatMap((z) => {
        const parts = punchPieces(doc, z);
        return parts.map((p, k) => {
          const x = PAD_X + p.from * pps;
          const w = (p.to - p.from) * pps;
          if (x + w < from || x > to) return null;
          const label = `Punch-in on ${nameOf(z)}, ${Math.round(z.scale * 100)}%, ${timecode(p.from)} to ${timecode(p.to)}`;
          return (
            <div key={`${z.id}-${k}`} data-testid="edit-punch-block" role="button" tabIndex={0} aria-label={label} title={label}
              onPointerDown={(e) => drag.down(e, z, 'move', parts[0].from, parts[parts.length - 1].to)} onPointerMove={drag.move} onPointerUp={() => drag.up(z)}
              onKeyDown={(e) => { if (e.key === 'Enter') { pictureUi.setOpen(z.person ?? null); editor.show('people'); } }}
              className={`${BLOCK} cursor-grab bg-[#F4FBD0] active:cursor-grabbing`} style={{ left: x, width: Math.max(4, w), top, height: ROW_H }}>
              {w > 60 && <span className="truncate pl-1">{nameOf(z)} {Math.round(z.scale * 100)}%</span>}
              {k === 0 && w > 18 && <span className={`${EDGE} left-0`} aria-hidden onPointerDown={(e) => drag.down(e, z, 'start', parts[0].from, parts[parts.length - 1].to)} onPointerMove={drag.move} onPointerUp={() => drag.up(z)} />}
              {k === parts.length - 1 && w > 18 && <span className={`${EDGE} right-0`} aria-hidden onPointerDown={(e) => drag.down(e, z, 'end', parts[0].from, parts[parts.length - 1].to)} onPointerMove={drag.move} onPointerUp={() => drag.up(z)} />}
            </div>
          );
        });
      })}
    </>
  );
}
