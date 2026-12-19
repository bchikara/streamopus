'use client';

import { colorOf, firstName, type Peer } from '@/lib/edit/collab';
import { FOCUS } from '../../ui';
import { FOLLOW_UI } from './useFollow';

/**
 * While following someone (collab-coediting phase 2): Figma's observation
 * frame, a border round the whole editor in that person's colour with their
 * name on a tab at the top, and Stop next to it. Drawn over the editor and
 * never catching the pointer, except the tab. Appears with a short fade;
 * reduced motion shows it at once.
 */
export function FollowFrame({ leader, onStop }: { leader: Peer; onStop: () => void }) {
  const color = colorOf(leader.userId);
  return (
    <div data-testid="edit-follow" data-name={leader.name} className="pointer-events-none fixed inset-0 z-[60] animate-[cue-appear_160ms_ease-out] motion-reduce:animate-none" style={{ boxShadow: `inset 0 0 0 3px ${color}` }}>
      <div {...{ [FOLLOW_UI]: '' }} role="status" className="pointer-events-auto absolute left-1/2 top-0 flex -translate-x-1/2 items-center gap-2 rounded-b-[10px] py-1 pl-3 pr-1 text-[13px] font-semibold text-white" style={{ backgroundColor: color }}>
        <span>Following {firstName(leader.name)}</span>
        <button type="button" onClick={onStop} className={`rounded-full bg-white px-2.5 py-0.5 text-[12px] font-semibold text-black hover:bg-[#F6F7F8] ${FOCUS}`}>Stop</button>
      </div>
    </div>
  );
}
