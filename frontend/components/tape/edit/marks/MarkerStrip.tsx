'use client';

import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Flag } from 'lucide-react';
import { chaptersInEdit } from '@/lib/edit/chapters';
import { FRAME_SEC } from '@/lib/edit/doc';
import { markerHex, moveMarker, placedMarkers } from '@/lib/edit/markers';
import { timecode } from '@/lib/edit/timeline';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { isPicked, pickWith, setAnchor, wantsMulti } from '../selection/ops';
import { PAD_X, RULER_H } from '../timeline/geometry';
import { MarkPopover, type PopoverTarget } from './MarkPopover';
import { deleteChapter, deleteMarker, moveChapter, placeMarker, renameChapter, setMarker } from './ops';

/**
 * The strip under the ruler: the edit's markers (coloured flags) and the
 * chapters of the takes it plays from (named tabs), both in EDITED time.
 * Final Cut's and Premiere's markers: click to jump there, drag to move,
 * Enter or a double click to name and colour it in place, Delete to remove;
 * Shift and Cmd/Ctrl add markers to a multi-selection like any timeline item.
 * Chapters move and rename the same way, and save to their take.
 */

const SLOP_PX = 3;
type Grab = { kind: 'marker' | 'chapter'; id: string; x0: number; t0: number; moved: boolean };

function useStripDrag(editor: Editor, pps: number) {
  const live = useRef({ editor, pps });
  live.current = { editor, pps };
  const grab = useRef<Grab | null>(null);
  const [chapterAt, setChapterAt] = useState<{ key: string; t: number } | null>(null);
  const onMove = useCallback((e: PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    if (!g.moved && Math.abs(e.clientX - g.x0) < SLOP_PX) return;
    g.moved = true;
    const { editor: ed, pps: px } = live.current;
    const t = Math.max(0, Math.min(ed.player.length, g.t0 + (e.clientX - g.x0) / px));
    if (g.kind === 'marker') ed.store.preview(moveMarker(ed.store.base(), ed.marks.studio, g.id, t) ?? ed.store.base());
    else setChapterAt({ key: g.id, t });
  }, []);
  const onUp = useCallback((e: PointerEvent) => {
    const g = grab.current;
    grab.current = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    setChapterAt(null);
    if (!g) return;
    const { editor: ed, pps: px } = live.current;
    if (!g.moved) { ed.player.seek(g.t0); return; }
    const t = Math.max(0, Math.min(ed.player.length, g.t0 + (e.clientX - g.x0) / px));
    if (g.kind === 'marker') ed.store.settle('Moved a marker');
    else void moveChapter(ed, g.id, t);
  }, [onMove]);
  const start = (e: ReactPointerEvent, kind: Grab['kind'], id: string, t0: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const ed = live.current.editor;
    if (kind === 'marker' && wantsMulti(e) && pickWith(ed, { kind: 'marker', id }, e)) return;
    if (kind === 'marker') { if (!isPicked(ed.selection, 'marker', id)) ed.select({ kind: 'marker', id }); setAnchor({ kind: 'marker', id }); }
    else ed.select({ kind: 'chapter', key: id });
    grab.current = { kind, id, x0: e.clientX, t0, moved: false };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  return { start, chapterAt };
}

export function MarkerStrip({ editor, pps, from, to }: { editor: Editor; pps: number; /** Only marks in this stretch of content pixels are rendered. */ from: number; to: number }) {
  const { store, marks, selection } = editor;
  const doc = store.doc;
  const markers = placedMarkers(doc, marks.studio);
  const chapters = chaptersInEdit(doc, marks.lists).shown;
  const drag = useStripDrag(editor, pps);
  const [open, setOpen] = useState<PopoverTarget | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const openFor = (el: HTMLElement, target: Omit<PopoverTarget, 'anchor'>) => setOpen({ ...target, anchor: el.getBoundingClientRect() });
  const keys = (e: KeyboardEvent<HTMLElement>, onOpen: () => void, nudge: (d: number) => void) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onOpen(); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); nudge((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : FRAME_SEC)); }
  };
  return (
    <>
      {chapters.map((c) => {
        const t = drag.chapterAt?.key === c.key ? drag.chapterAt.t : c.edited;
        const x = PAD_X + t * pps;
        if (x < from - 120 || x > to) return null;
        const on = selection?.kind === 'chapter' && selection.key === c.key;
        const show = (el: HTMLElement) => openFor(el, { kind: 'chapter', id: c.key, label: c.title, time: timecode(c.edited) });
        return (
          <button key={c.key} type="button" data-role="button" data-testid="edit-chapter" data-chapter={c.key} aria-pressed={on}
            aria-label={`Chapter: ${c.title}, at ${timecode(c.edited)}. Enter to rename, arrows move it.`} title={`${c.title} (${timecode(c.edited)}). Double click to rename.`}
            onPointerDown={(e) => drag.start(e, 'chapter', c.key, c.edited)} onDoubleClick={(e) => show(e.currentTarget)}
            onKeyDown={(e) => keys(e, () => show(e.currentTarget), (d) => void moveChapter(editor, c.key, Math.max(0, c.edited + Math.sign(d) * Math.max(1, Math.abs(d)))))}
            className={`absolute z-[3] flex h-[16px] max-w-[140px] before:absolute before:content-[''] before:-inset-y-1 cursor-grab touch-none items-center rounded-r-[5px] border border-l-[3px] border-black pl-1 pr-1.5 text-[10px] font-semibold leading-none text-black active:cursor-grabbing ${on ? 'bg-[#C7F000] shadow-[0_0_0_1.5px_#000]' : 'bg-white'} ${FOCUS}`}
            style={{ left: x, top: RULER_H + 2 }}>
            <span className="truncate">{c.title}</span>
          </button>
        );
      })}
      {markers.map((m) => {
        const x = PAD_X + m.edited * pps;
        if (x < from || x > to) return null;
        const on = isPicked(selection, 'marker', m.id);
        const show = (el: HTMLElement) => openFor(el, { kind: 'marker', id: m.id, label: m.label, color: m.color, sponsor: Boolean(m.sponsor), time: timecode(m.edited) });
        return (
          <button key={m.id} type="button" data-role="button" data-testid="edit-marker" data-marker={m.id} aria-pressed={on}
            aria-label={`${m.sponsor ? 'Sponsor read' : 'Marker'}: ${m.label}, at ${timecode(m.edited)}. Enter to name it, arrows move it.`} title={`${m.label} (${timecode(m.edited)}). Double click to name it.`}
            onPointerDown={(e) => drag.start(e, 'marker', m.id, m.edited)} onDoubleClick={(e) => show(e.currentTarget)}
            onKeyDown={(e) => keys(e, () => show(e.currentTarget), (d) => placeMarker(editor, m.id, m.edited + d))}
            className={`absolute z-[4] grid h-[16px] w-[16px] -translate-x-1/2 before:absolute before:content-[''] before:-inset-1 cursor-grab touch-none place-items-center rounded-[5px] border border-black text-black active:cursor-grabbing ${on ? 'shadow-[0_0_0_2px_#fff,0_0_0_3.5px_#000]' : ''} ${FOCUS}`}
            style={{ left: x, top: RULER_H + 2, background: markerHex(m.color) }}>
            {m.sponsor ? <span aria-hidden className="text-[8px] font-bold leading-none">AD</span> : <Flag size={9} aria-hidden />}
          </button>
        );
      })}
      {open && (
        <MarkPopover target={open} onClose={close}
          onRename={(label) => (open.kind === 'marker' ? setMarker(editor, open.id, { label }) : void renameChapter(editor, open.id, label))}
          onColor={(color) => { setMarker(editor, open.id, { color }); setOpen({ ...open, color }); }}
          onSponsor={(sponsor) => { setMarker(editor, open.id, { sponsor }); setOpen({ ...open, sponsor }); }}
          onDelete={() => (open.kind === 'marker' ? deleteMarker(editor, open.id) : void deleteChapter(editor, open.id))} />
      )}
    </>
  );
}
