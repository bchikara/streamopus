'use client';

import { LayoutGrid, List, Search } from 'lucide-react';
import { SORTS, type AssetQuery, type AssetSort, type KindFilter, type UseFilter } from '@/lib/assets/library';
import { FOCUS } from '../../ui';

/** Search, type and use filters, sort and the grid/list switch, in one row (Linear's view bar). */

const SELECT = `rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] font-medium ${FOCUS}`;

export function AssetToolbar({ query, set, view, setView, lockKind }: {
  query: AssetQuery; set: (p: Partial<AssetQuery>) => void; view: 'grid' | 'list'; setView: (v: 'grid' | 'list') => void; lockKind?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[15px] focus-within:shadow-[0_0_0_3px_#C7F000]">
        <Search size={16} className="text-[#6B6F76]" aria-hidden />
        <input value={query.text} onChange={(e) => set({ text: e.target.value })} placeholder="Search by name, #tag or type" aria-label="Search assets" data-testid="asset-search" className="w-full min-w-0 bg-transparent outline-none placeholder:text-[#6B6F76]" />
      </label>
      {!lockKind && (
        <select aria-label="Type" value={query.kind} onChange={(e) => set({ kind: e.target.value as KindFilter })} className={SELECT} data-testid="asset-kind">
          <option value="all">All types</option><option value="image">Images</option><option value="video">Videos</option><option value="sound">Sounds</option>
        </select>
      )}
      <select aria-label="Use" value={query.use} onChange={(e) => set({ use: e.target.value as UseFilter })} className={SELECT} data-testid="asset-use">
        <option value="all">Used or not</option><option value="used">Used</option><option value="unused">Unused</option>
      </select>
      <select aria-label="Sort by" value={query.sort} onChange={(e) => set({ sort: e.target.value as AssetSort })} className={SELECT}>
        {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select>
      <div role="radiogroup" aria-label="View" className="flex shrink-0 rounded-full border-[1.5px] border-black bg-white p-1">
        {(['grid', 'list'] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={view === v} aria-label={v === 'list' ? 'List view' : 'Grid view'} onClick={() => setView(v)}
            className={`grid h-7 w-7 place-items-center rounded-full ${view === v ? 'bg-black text-white' : 'text-[#6B6F76] hover:text-black'} ${FOCUS}`}>
            {v === 'list' ? <List size={15} /> : <LayoutGrid size={15} />}
          </button>
        ))}
      </div>
    </div>
  );
}
