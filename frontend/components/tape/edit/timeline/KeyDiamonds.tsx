'use client';

import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { EditOverlay } from '@/lib/edit/doc';
import { keyEdited, moveKey } from '@/lib/edit/overlayKeys';
import { timecode } from '@/lib/edit/timeline';
import type { Editor } from '../editor';
import { pickOverlay } from '../overlays/ops';
import { seenFor } from '../overlays/OverlayStage';

/**
 * An added source's keyframes as diamonds on its timeline block (CapCut, Premiere and Final Cut all mark
 * keyframes on the clip). Click one to put the playhead on it; drag it along the block to move it in time
 * (one undo step); delete and easing are in the source's Keyframes settings. Arrow keys move a focused one
 * by a frame (Shift: a second).
 */

const SLOP_PX = 3;
const FRAME = 1 / 30;

export function KeyDiamonds({ editor, o, part, pps }: { editor: Editor; o: EditOverlay; part: { from: number; to: number }; pps: number }) {
  const drag = useRef<{ t: number; x0: number; moved: boolean } | null>(null);
  const { store, player } = editor;
  const doc = store.doc;
  if (!o.keys?.length) return null;
  const seen = seenFor(doc, o);
  const begin = (e: ReactPointerEvent, t: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    drag.current = { t, x0: e.clientX, moved: false };
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || (!d.moved && Math.abs(ev.clientX - d.x0) < SLOP_PX)) return;
      d.moved = true;
      store.preview(moveKey(store.base(), o.id, d.t, d.t + (ev.clientX - d.x0) / pps, seen) ?? store.base());
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const d = drag.current;
      drag.current = null;
      if (d?.moved) { store.settle('Moved a keyframe'); return; }
      pickOverlay(editor, o.id);
      const at = keyEdited(store.doc, o, t);
      if (at !== null) player.seek(at);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  return (
    <>
      {o.keys.map((k, i) => {
        const at = keyEdited(doc, o, k.t);
        if (at === null || at < part.from - 1e-6 || at > part.to + 1e-6) return null;
        return (
          <span key={`${k.t}-${i}`} role="slider" tabIndex={0} data-testid="key-diamond" aria-orientation="horizontal" aria-label={`Keyframe of ${o.layer.name}`} aria-valuemin={0} aria-valuemax={Math.round(seen * 100) / 100} aria-valuenow={k.t} aria-valuetext={timecode(at, true)}
            onPointerDown={(e) => begin(e, k.t)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault(); e.stopPropagation();
              const next = moveKey(doc, o.id, k.t, k.t + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : FRAME), seen);
              if (next) store.commit(next, 'Moved a keyframe');
            }}
            className="absolute top-1/2 z-[8] h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-ew-resize touch-none rounded-[1.5px] border-[1.5px] border-black bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
            style={{ left: (at - part.from) * pps }} />
        );
      })}
    </>
  );
}
