'use client';

import { Eye } from 'lucide-react';
import { activityLine, colorOf, firstName, initialsOf, phraseOf, sameWork, uniquePeople, type Doing, type Peer } from '@/lib/edit/collab';

/**
 * Who else has this edit open, in the editor's top bar (collab-coediting,
 * phase 1). Pattern: Figma's and Google Docs' avatar stack (a ring in each
 * person's own colour, the same colour as their playhead on the timeline,
 * name and activity on hover) plus Descript's one calm line saying what the
 * other person is doing. Ambient, never blocking; nothing shows when you are
 * alone. A viewer sees a "View only" chip (Google Docs' "View only").
 */

const SHOWN = 4;

export function PeopleHere({ peers, readOnly, mine }: { peers: Peer[]; readOnly: boolean; /** What this person is doing: someone on the same part gets an "also". */ mine: Doing }) {
  const people = uniquePeople(peers);
  const same = sameWork(peers, mine);
  const line = same ? `${firstName(same.name)} is also ${phraseOf(same.doing)}` : activityLine(peers);
  return (
    <div className="flex min-w-0 items-center gap-2" data-testid="edit-people">
      {readOnly && (
        <span data-testid="edit-view-only" className="inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] border-black bg-[#F6F7F8] px-2.5 py-0.5 text-[12px] font-semibold text-black">
          <Eye size={13} aria-hidden /> View only
        </span>
      )}
      {people.length > 0 && (
        <>
          <ul aria-label="People in this edit" className="flex shrink-0 -space-x-1.5">
            {people.slice(0, SHOWN).map((p) => (
              <li key={p.userId} data-testid="edit-peer" data-name={p.name} title={`${p.name}: ${p.canEdit ? phraseOf(p.doing) : 'watching (view only)'}`}
                className="grid h-7 w-7 place-items-center rounded-full border-2 border-white text-[11px] font-semibold text-white ring-2 transition-transform duration-200 motion-reduce:transition-none"
                style={{ backgroundColor: colorOf(p.userId), ['--tw-ring-color' as string]: colorOf(p.userId) }}>
                <span aria-hidden>{initialsOf(p.name)}</span>
                <span className="sr-only">{firstName(p.name)}</span>
              </li>
            ))}
            {people.length > SHOWN && <li className="grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-black text-[11px] font-semibold text-white">+{people.length - SHOWN}</li>}
          </ul>
          <p role="status" data-testid="edit-activity" className="hidden min-w-0 truncate text-[13px] text-[#4A4E55] lg:block">{line}</p>
        </>
      )}
    </div>
  );
}
