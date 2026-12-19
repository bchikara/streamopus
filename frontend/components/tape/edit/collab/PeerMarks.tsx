'use client';

import { colorOf, firstName, type Peer } from '@/lib/edit/collab';
import { placeMark, type ChangeMark } from '@/lib/edit/collabView';
import type { EditDoc } from '@/lib/edit/doc';
import { PAD_X } from '../timeline/geometry';

/**
 * Other people's playheads and selections on the timeline, each in that
 * person's colour (Figma's multiplayer cursors and selection outlines; Google
 * Docs' coloured caret with a name flag). Drawn under the own playhead,
 * never catching the pointer, so they inform without getting in the way.
 * Times are the other person's EDITED seconds; while their saved change is
 * still on its way the two timelines can differ for a moment.
 *
 * Phase 2: a selection carries the person's name on its band (which part
 * each person is working on), and a stretch someone just cut or brought back
 * is marked in their colour for a few seconds ("Maya cut"), then fades:
 * Google Docs shows another person's edit appear at their caret, Figma
 * outlines what another editor changed. Never a toast, never a dialog.
 */

function ChangeMarks({ marks, doc, pps, height }: { marks: ChangeMark[]; doc: EditDoc; pps: number; height: number }) {
  return (
    <>
      {marks.map((m) => {
        const at = placeMark(doc, m);
        if (!at) return null;
        const label = `${firstName(m.name)} ${m.kind === 'cut' ? 'cut' : 'brought back'}`;
        const width = Math.max(3, (at.to - at.from) * pps);
        return (
          <div key={m.id} data-testid="edit-change-mark" data-name={m.name} data-kind={m.kind} className="absolute top-0 animate-[cue-appear_200ms_ease-out] motion-reduce:animate-none" style={{ left: PAD_X + at.from * pps - (m.kind === 'cut' ? 1 : 0), width, height }}>
            <div className="absolute inset-0 rounded-[3px]" style={{ backgroundColor: m.kind === 'cut' ? m.color : `${m.color}33`, outline: `2px solid ${m.color}` }} />
            <span className="absolute bottom-1 left-1 whitespace-nowrap rounded-[4px] px-1 text-[10px] font-semibold leading-[14px] text-white" style={{ backgroundColor: m.color }}>{label}</span>
          </div>
        );
      })}
    </>
  );
}

export function PeerMarks({ peers, pps, height, marks = [], doc }: { peers: Peer[]; pps: number; height: number; marks?: ChangeMark[]; doc?: EditDoc }) {
  if (peers.length === 0 && marks.length === 0) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-[5]">
      {doc && <ChangeMarks marks={marks} doc={doc} pps={pps} height={height} />}
      {peers.map((p) => {
        const color = colorOf(p.userId);
        return (
          <div key={p.cid} data-testid="edit-peer-mark" data-name={p.name}>
            {typeof p.from === 'number' && typeof p.to === 'number' && p.to > p.from && (
              <div data-testid="edit-peer-section" data-name={p.name} className="absolute top-0 rounded-[3px] border-x-2" style={{ left: PAD_X + p.from * pps, width: Math.max(2, (p.to - p.from) * pps), height, borderColor: color, backgroundColor: `${color}1F` }}>
                <span className="absolute bottom-1 left-0.5 max-w-full truncate rounded-[4px] px-1 text-[10px] font-semibold leading-[14px] text-white" style={{ backgroundColor: color }}>{firstName(p.name)}</span>
              </div>
            )}
            {typeof p.at === 'number' && (
              <div className="absolute top-0 transition-transform duration-200 ease-out motion-reduce:transition-none" style={{ transform: `translateX(${PAD_X + p.at * pps}px)`, height }}>
                <span className="absolute left-0 top-0 whitespace-nowrap rounded-[4px] rounded-bl-none px-1 text-[10px] font-semibold leading-[14px] text-white" style={{ backgroundColor: color }}>{firstName(p.name)}</span>
                <span className="absolute bottom-0 left-0 top-[14px] w-[2px]" style={{ backgroundColor: color }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
