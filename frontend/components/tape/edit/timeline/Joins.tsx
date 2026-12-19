'use client';

import { useMemo } from 'react';
import { Plus } from 'lucide-react';
import { joinsOf, placedOf, TRANSITION_NAMES } from '@/lib/edit/transitionOps';
import { timecode } from '@/lib/edit/timeline';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { addTransition, pickJoin } from '../transitions/ops';
import { PAD_X, TRACK_TOP } from './geometry';

/**
 * Transitions on the timeline, on the cut they belong to (iMovie puts a transition's icon on the join between two
 * clips; Clipchamp shows a + there when the pointer is near). A cut with a transition shows a band as wide as the
 * transition, with an hourglass for a dissolve, push or wipe and a dot for a dip; a cut without one shows a + on
 * hover or keyboard focus that adds the default transition. Clicking either picks the cut and opens the
 * Transitions panel. Cuts closer together than a marker are thinned out (zoom in to reach each one).
 */

const MIN_GAP_PX = 18;
const SIZE = 18;

export function Joins({ editor, pps, trackH, from, to }: { editor: Editor; pps: number; trackH: number; from: number; to: number }) {
  const { store, selection, source } = editor;
  const doc = store.doc;
  const joins = useMemo(() => joinsOf(doc), [doc]);
  const placed = useMemo(() => new Map(placedOf(doc, source.duration).map((p) => [p.clip, p])), [doc, source.duration]);
  const top = TRACK_TOP + trackH - SIZE - 3;
  let lastX = -Infinity;
  return (
    <>
      {joins.map((j, n) => {
        const x = PAD_X + j.at * pps;
        if (x - lastX < MIN_GAP_PX) return null;
        lastX = x;
        if (x < from || x > to) return null;
        const p = placed.get(j.clip);
        const picked = selection?.kind === 'join' && selection.id === j.clip;
        if (!p) {
          return (
            <button key={j.clip} type="button" data-role="button" data-testid="edit-join" data-has="0" onClick={() => addTransition(editor, j.clip)}
              title="Add a transition" aria-label={`Cut ${n + 1} at ${timecode(j.at)}: add a transition`}
              className={`group/j absolute z-[5] grid -translate-x-1/2 place-items-center ${FOCUS}`} style={{ left: x, top, width: SIZE + 8, height: SIZE }}>
              <span className={`grid h-[18px] w-[18px] place-items-center rounded-full border-[1.5px] border-black bg-white opacity-0 transition-opacity group-hover/j:opacity-100 group-focus-visible/j:opacity-100 ${picked ? '!opacity-100 bg-[#C7F000]' : 'hover:bg-[#C7F000]'}`}>
                <Plus size={11} aria-hidden />
              </span>
            </button>
          );
        }
        const w = Math.max(SIZE, 2 * p.half * pps);
        const dip = p.kind === 'black' || p.kind === 'white';
        return (
          <button key={j.clip} type="button" data-role="button" data-testid="edit-join" data-has="1" data-kind={p.kind} aria-pressed={picked} onClick={() => pickJoin(editor, j.clip)}
            title={`${TRANSITION_NAMES[p.kind]}, ${(2 * p.half).toFixed(2)} s`} aria-label={`Cut ${n + 1} at ${timecode(j.at)}: ${TRANSITION_NAMES[p.kind]}, ${(2 * p.half).toFixed(1)} seconds`}
            className={`absolute z-[5] -translate-x-1/2 overflow-hidden rounded-[6px] border-[1.5px] border-black ${picked ? 'bg-[#C7F000] shadow-[0_2px_0_0_#000]' : 'bg-white hover:bg-[#EAF9A6]'} ${FOCUS}`}
            style={{ left: x, top, width: w, height: SIZE }}>
            <svg aria-hidden viewBox="0 0 20 12" preserveAspectRatio="none" className="absolute inset-[3px] h-[calc(100%-6px)] w-[calc(100%-6px)]">
              {dip
                ? <><path d="M0 0 L10 12 L20 0" fill="none" stroke="#000" strokeWidth="1.4" vectorEffect="non-scaling-stroke" /><circle cx="10" cy="6" r="2.4" fill={p.kind === 'white' ? '#fff' : '#000'} stroke="#000" strokeWidth="1" vectorEffect="non-scaling-stroke" /></>
                : <path d="M0 0 L20 12 M0 12 L20 0" fill="none" stroke="#000" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />}
            </svg>
          </button>
        );
      })}
    </>
  );
}
