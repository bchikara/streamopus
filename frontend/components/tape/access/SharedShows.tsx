'use client';

import type { ReactNode } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { getData } from '@/lib/net/loadError';
import { loadShared, ROLE_WORDS } from '@/lib/access/api';
import type { LibraryItem, LibraryShow } from '../library/data';
import { RowsSkeleton } from '../states/Skeleton';
import { EmptyState } from '../states/EmptyState';
import { RequestAccess } from './RequestAccess';

/**
 * Shows shared with you as a guest (Google Drive's "Shared with me"): a
 * short list under your own shows in the Library, and the shared show's
 * sessions when one is picked. A show that is neither yours nor shared with
 * you shows "Request access" in place (RequestAccess.tsx).
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function SharedWithYou({ selected, onPick }: { selected: string | null; onPick: (id: string) => void }) {
  const q = useApiData('access:shared', loadShared);
  const shows = q.data ?? [];
  if (!shows.length) return null;
  return (
    <div className="mt-5" data-testid="shared-with-you">
      <p className="mb-2 text-[13px] font-medium text-[#6B6F76]">Shared with you</p>
      <ul className="flex gap-1 overflow-x-auto lg:flex-col">
        {shows.map((s) => (
          <li key={s.id}>
            <button type="button" aria-pressed={selected === s.id} onClick={() => onPick(s.id)} title={`${ROLE_WORDS[s.role].label}${s.workspace ? ` · ${s.workspace}` : ''}`}
              className={`flex w-full items-center justify-between gap-3 whitespace-nowrap rounded-[10px] px-3 py-2 text-left text-[15px] ${selected === s.id ? 'bg-black text-white' : 'hover:bg-[#F5F6F7]'} ${FOCUS}`}>
              <span className="truncate">{s.name}</span><span className={`text-[12px] ${selected === s.id ? 'text-white/70' : 'text-[#6B6F76]'}`}>{s.role === 'editor' ? 'Edit' : 'Comment'}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface ShowPage { items: LibraryItem[]; shows: LibraryShow[] }
const pick = (b: Record<string, unknown>): ShowPage | undefined => (Array.isArray(b.items) && Array.isArray(b.shows) ? { items: b.items as LibraryItem[], shows: b.shows as LibraryShow[] } : undefined);

/** A show picked by id that is not in your own list: its sessions when shared with you, else Request access. */
export function OtherShow({ showId, render }: { showId: string; render: (items: LibraryItem[]) => ReactNode }) {
  const q = useApiData(`library:show:${showId}`, () => getData(`/api/library?show=${encodeURIComponent(showId)}`, pick));
  if (!q.data) return q.error ? <RequestAccess projectId={showId} /> : <RowsSkeleton label="Loading the show" rows={3} />;
  const show = q.data.shows.find((s) => s.id === showId);
  if (!show) return <RequestAccess projectId={showId} />;
  const items = q.data.items.filter((i) => i.showId === showId);
  return (
    <div data-testid="shared-show" className="space-y-3">
      <p className="text-[14px] text-[#4A4E55]">Shared with you: {show.name}. You see only this show.</p>
      {items.length ? render(items) : <EmptyState title="Nothing in this show yet." body="Sessions appear here once the team records or adds them." />}
    </div>
  );
}
