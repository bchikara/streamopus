'use client';

import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { length, useLibrary, when } from '../library/data';
import { FOCUS, LIST_CARD } from '../ui';
import { RowsSkeleton } from '../states/Skeleton';
import type { RecordingRef } from '@/lib/tools/registry';

/** Pick one recording for a tool: newest first, searchable, its latest take. */
export function RecordingPicker({ onPick }: { onPick: (r: RecordingRef) => void }) {
  const { data } = useLibrary();
  const [q, setQ] = useState('');
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.items ?? []).filter((i) => i.takes.length > 0 && (!needle || `${i.name} ${i.showName}`.toLowerCase().includes(needle))).slice(0, 30);
  }, [data, q]);
  if (!data) return <RowsSkeleton label="Loading your recordings" rows={3} />;
  if (!data.items.some((i) => i.takes.length)) return <p className="text-[15px] text-[#4A4E55]">No recordings yet. Drop a file instead.</p>;
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-2 focus-within:outline focus-within:outline-2 focus-within:outline-offset-[3px] focus-within:outline-black">
        <Search size={16} className="text-[#6B6F76]" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a recording" aria-label="Find a recording" className="w-full min-w-0 bg-transparent text-[15px] outline-none placeholder:text-[#6B6F76] max-sm:text-[16px]" />
      </label>
      <ul className={`max-h-[320px] overflow-y-auto ${LIST_CARD}`} aria-label="Recordings">
        {items.map((i) => {
          const take = i.takes[i.takes.length - 1];
          return (
            <li key={i.key}>
              <button type="button" onClick={() => onPick({ key: i.key, id: take.id, name: i.name })} className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#F6F7F8] ${FOCUS}`}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{i.name}</span>
                  <span className="block truncate text-[13px] text-[#6B6F76]">{i.showName} · {when(i.at)}</span>
                </span>
                <span className="shrink-0 text-[13px] tabular-nums text-[#4A4E55]">{length(i.durationSec)}</span>
              </button>
            </li>
          );
        })}
        {items.length === 0 && <li className="px-4 py-3 text-[14px] text-[#6B6F76]">Nothing matches that.</li>}
      </ul>
    </div>
  );
}
