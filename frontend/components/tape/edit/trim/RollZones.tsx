'use client';

import { useMemo } from 'react';
import { spans } from '@/lib/edit/doc';
import { timecode } from '@/lib/edit/timeline';
import type { Editor } from '../editor';
import { GRIP_H, PAD_X, TRACK_TOP } from '../timeline/geometry';
import { beginTrim, nudgeCut, useLiveTrim } from './session';

/**
 * A roll zone on every cut: the narrow middle of the edit point, between the two clip edges (Final Cut's Trim tool
 * and DaVinci's trim mode roll when the pointer is on the middle of an edit and ripple on either side of it; Premiere
 * needs a separate Rolling Edit tool, which users forget is on). The edges stay ripple trims, so both kinds are a
 * pointer position away and the cursor says which one is under it: a double bar for a roll, an arrow for an edge.
 * Drag to roll (trim/drags.ts), double-click or Enter for the precision trimmer (two-up), arrows or , . for a frame.
 * Cuts closer together than the zone are thinned out, as the transition buttons are.
 */

const W = 8;
const MIN_GAP_PX = 22;
const JOIN_ROOM = 22;

export function RollZones({ editor, pps, trackH, from, to }: { editor: Editor; pps: number; trackH: number; from: number; to: number }) {
  const doc = editor.store.doc;
  const all = useMemo(() => spans(doc), [doc]);
  const live = useLiveTrim();
  const rolling = live?.session.target.kind === 'roll' ? live.session.target.index : -1;
  let lastX = -Infinity;
  return (
    <>
      {all.slice(1).map((s) => {
        const x = PAD_X + s.from * pps;
        if (x - lastX < MIN_GAP_PX || (s.to - s.from) * pps < 24 || (all[s.index - 1].to - all[s.index - 1].from) * pps < 24) return null;
        lastX = x;
        if (x < from || x > to) return null;
        const on = rolling === s.index;
        return (
          <span key={s.clip.id} data-role="roll" data-clip={s.clip.id} data-testid="edit-roll" role="button" tabIndex={0} aria-pressed={on}
            title="Roll this cut: drag to move it, the edit keeps its length. Double-click for the precision trimmer."
            aria-label={`Cut ${s.index} at ${timecode(s.from, true)}: roll. Left and right arrows move it a frame, Enter opens the precision trimmer.`}
            onDoubleClick={() => beginTrim(editor, { kind: 'roll', index: s.index }, 'keys')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); beginTrim(editor, { kind: 'roll', index: s.index }, 'keys'); return; }
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault(); e.stopPropagation();
              editor.select({ kind: 'join', id: s.clip.id });
              nudgeCut(editor, e.key === 'ArrowLeft' ? -1 : 1);
            }}
            className="group/r absolute z-[4] -translate-x-1/2 cursor-col-resize touch-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
            style={{ left: x, width: W, top: TRACK_TOP + GRIP_H, height: Math.max(8, trackH - GRIP_H - JOIN_ROOM) }}>
            <span aria-hidden className={`absolute inset-y-1 left-1/2 w-[6px] -translate-x-1/2 rounded-full border-[1.5px] border-black transition-opacity ${on ? 'bg-[#C7F000] opacity-100' : 'bg-[#C7F000] opacity-0 group-hover/r:opacity-100 group-focus-visible/r:opacity-100'}`} />
          </span>
        );
      })}
    </>
  );
}
