'use client';

import { colorOf, firstName, type Peer } from '@/lib/edit/collab';
import { PAD_X } from '../timeline/geometry';

/**
 * Other people's playheads and selections on the timeline, each in that
 * person's colour (Figma's multiplayer cursors and selection outlines; Google
 * Docs' coloured caret with a name flag). Drawn under the own playhead,
 * never catching the pointer, so they inform without getting in the way.
 * Times are the other person's EDITED seconds; while their saved change is
 * still on its way the two timelines can differ for a moment.
 */

export function PeerMarks({ peers, pps, height }: { peers: Peer[]; pps: number; height: number }) {
  if (peers.length === 0) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-[5]">
      {peers.map((p) => {
        const color = colorOf(p.userId);
        return (
          <div key={p.cid} data-testid="edit-peer-mark" data-name={p.name}>
            {typeof p.from === 'number' && typeof p.to === 'number' && p.to > p.from && (
              <div className="absolute top-0 rounded-[3px] border-x-2" style={{ left: PAD_X + p.from * pps, width: Math.max(2, (p.to - p.from) * pps), height, borderColor: color, backgroundColor: `${color}1F` }} />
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
