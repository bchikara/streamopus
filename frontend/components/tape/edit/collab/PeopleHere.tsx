'use client';

import { Eye } from 'lucide-react';
import { activityLine, colorOf, firstName, initialsOf, phraseOf, sameWork, uniquePeople, type Doing, type Peer } from '@/lib/edit/collab';
import { viewersLine, type Viewer } from '@/lib/edit/collabView';
import { FOCUS } from '../../ui';
import { FOLLOW_UI } from './useFollow';

/**
 * Who else has this edit open, in the editor's top bar (collab-coediting).
 * Pattern: Figma's and Google Docs' avatar stack (a ring in each person's
 * own colour, the same colour as their playhead on the timeline, name and
 * activity on hover) plus Descript's one calm line saying what the other
 * person is doing. Ambient, never blocking; nothing shows when you are
 * alone. A viewer sees a "View only" chip (Google Docs' "View only").
 *
 * Phase 2: an avatar is a button that follows that person (Figma: click an
 * avatar to follow; pressed while following, again to stop). People on the
 * review page follow the stack as grey eye chips (Google Docs lists link
 * viewers in the same row, set apart from editors); they cannot be followed.
 */

const SHOWN = 4;
const VIEWERS_SHOWN = 3;

interface Props {
  peers: Peer[]; readOnly: boolean; /** What this person is doing: someone on the same part gets an "also". */ mine: Doing;
  viewers?: Viewer[]; following?: string | null; onFollow?: (cid: string) => void;
}

function Avatar({ p, pressed, onFollow }: { p: Peer; pressed: boolean; onFollow?: (cid: string) => void }) {
  const color = colorOf(p.userId);
  const what = p.canEdit ? phraseOf(p.doing) : 'watching (view only)';
  return (
    <li>
      <button type="button" data-testid="edit-peer" data-name={p.name} aria-pressed={pressed} disabled={!onFollow} onClick={() => onFollow?.(p.cid)} {...{ [FOLLOW_UI]: '' }}
        title={pressed ? `Following ${p.name}. Click to stop.` : `${p.name}: ${what}. Click to follow.`} aria-label={pressed ? `Stop following ${firstName(p.name)}` : `Follow ${firstName(p.name)}, ${what}`}
        className={`grid h-7 w-7 place-items-center rounded-full border-2 border-white text-[11px] font-semibold text-white ring-2 transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:transition-none ${pressed ? 'outline outline-2 outline-offset-2 outline-black' : ''} ${FOCUS}`}
        style={{ backgroundColor: color, ['--tw-ring-color' as string]: color }}>
        <span aria-hidden>{initialsOf(p.name)}</span>
      </button>
    </li>
  );
}

export function PeopleHere({ peers, readOnly, mine, viewers = [], following = null, onFollow }: Props) {
  const people = uniquePeople(peers);
  const same = sameWork(peers, mine);
  const line = same ? `${firstName(same.name)} is also ${phraseOf(same.doing)}` : activityLine(peers) || viewersLine(viewers);
  return (
    <div className="flex min-w-0 items-center gap-2" data-testid="edit-people">
      {readOnly && (
        <span data-testid="edit-view-only" className="inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] border-black bg-[#F6F7F8] px-2.5 py-0.5 text-[12px] font-semibold text-black">
          <Eye size={13} aria-hidden /> View only
        </span>
      )}
      {people.length > 0 && (
        <ul aria-label="People in this edit" className="flex shrink-0 -space-x-1.5">
          {people.slice(0, SHOWN).map((p) => <Avatar key={p.userId} p={p} pressed={following === p.cid} onFollow={onFollow} />)}
          {people.length > SHOWN && <li className="grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-black text-[11px] font-semibold text-white">+{people.length - SHOWN}</li>}
        </ul>
      )}
      {viewers.length > 0 && (
        <ul aria-label="On the review page" className="flex shrink-0 -space-x-1.5">
          {viewers.slice(0, VIEWERS_SHOWN).map((v) => (
            <li key={v.key} data-testid="edit-viewer" data-name={v.name} title={`${v.name || 'Someone'} is watching on the review page`}
              className="grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-[#E3E5E8] text-[11px] font-semibold text-[#4A4E55] ring-1 ring-[#C9CDD2]">
              {v.name ? <span aria-hidden>{initialsOf(v.name)}</span> : <Eye size={12} aria-hidden />}
              <span className="sr-only">{v.name || 'Someone'} on the review page</span>
            </li>
          ))}
          {viewers.length > VIEWERS_SHOWN && <li className="grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-[#E3E5E8] text-[11px] font-semibold text-[#4A4E55]">+{viewers.length - VIEWERS_SHOWN}</li>}
        </ul>
      )}
      {line && <p role="status" data-testid="edit-activity" className="hidden min-w-0 truncate text-[13px] text-[#4A4E55] lg:block">{line}</p>}
    </div>
  );
}
