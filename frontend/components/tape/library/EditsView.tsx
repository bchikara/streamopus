'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Scissors, Search } from 'lucide-react';
import { HAS, HAS_LABELS, isFiltered, paramsFromSearch, rangeText, searchWith, SORT_LABELS, SORTS, DEFAULT_PARAMS, type EditListParams, type EditListRow } from '@/lib/edit/library';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, KBD, SEGMENT, SEGMENTED, SELECTED } from '../ui';
import { EmptyState } from '../states/EmptyState';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { StaleNote } from '../states/DataView';
import { EditRow } from './EditListRow';
import { useAllEdits, useEditActions } from './editsData';

/**
 * "All my edits": every edit across shows and takes, in the Library as a
 * second view next to Sessions rather than a new top-level page
 * (docs/APP_STRUCTURE_RESEARCH.md: the Library holds the work's own objects;
 * no page per backend entity). Pattern from Canva's Projects and Kapwing's
 * workspace list (one list of everything you have made, search, sort by last
 * edited, name or length) and Riverside's Edits tab (an edit is shown with
 * its recording and its exports). Filters and sort sit in one toolbar, the
 * shows in the same side list as Sessions, the view lives in the address so
 * Back returns to it. Keyboard: / searches, j/k or arrows move, Enter opens.
 */

const SEARCH_DELAY_MS = 250;

function useEditParams() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const params = useMemo(() => paramsFromSearch(sp), [sp]);
  // The view asked for last: router.replace lands a moment later, so two quick clicks (a filter, then a show)
  // must build on the first one, not on the address as it still is.
  const pending = useRef<string | null>(null);
  useEffect(() => { pending.current = null; }, [sp]);
  const set = (next: Partial<EditListParams>) => {
    const now = new URLSearchParams(pending.current ?? sp.toString());
    const merged = { ...paramsFromSearch(now), ...next, page: next.page ?? 1 };
    const search = searchWith(now.toString(), merged);
    pending.current = search;
    router.replace(`${pathname}?${search}`, { scroll: false });
  };
  return { params, set };
}

function useRowKeys(rows: EditListRow[], searchRef: React.RefObject<HTMLInputElement | null>, listRef: React.RefObject<HTMLUListElement | null>) {
  const [index, setIndex] = useState(-1);
  useEffect(() => { setIndex(-1); }, [rows]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      const inMenu = e.target instanceof HTMLElement && Boolean(e.target.closest('[role="menu"],[role="alertdialog"]'));
      if (inMenu || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/' && !typing) { e.preventDefault(); searchRef.current?.focus(); return; }
      if (typing) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return; }
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(rows.length - 1, i + 1)); }
      if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(0, i - 1)); }
      if (e.key === 'Enter' && index >= 0 && e.target === document.body) listRef.current?.querySelectorAll<HTMLAnchorElement>('[data-row-link]')[index]?.click();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, index, searchRef, listRef]);
  return index;
}

function Toolbar({ params, set, searchRef }: { params: EditListParams; set: (p: Partial<EditListParams>) => void; searchRef: React.RefObject<HTMLInputElement | null> }) {
  const [text, setText] = useState(params.q);
  useEffect(() => { setText(params.q); }, [params.q]);
  useEffect(() => {
    if (text.trim() === params.q.trim()) return;
    const id = window.setTimeout(() => set({ q: text }), SEARCH_DELAY_MS);
    return () => window.clearTimeout(id);
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex min-w-0 flex-1 items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[15px] focus-within:shadow-[0_0_0_3px_#C7F000] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[3px] focus-within:outline-black sm:max-w-[320px]">
        <Search size={16} className="text-[#6B6F76]" aria-hidden />
        <input ref={searchRef} value={text} onChange={(e) => setText(e.target.value)} placeholder="Search edits, shows, takes" aria-label="Search your edits" className="w-full min-w-0 bg-transparent outline-none placeholder:text-[#6B6F76]" />
        <kbd aria-hidden className={`hidden sm:inline ${KBD}`}>/</kbd>
      </label>
      <div role="group" aria-label="Exports" className={`${SEGMENTED} overflow-x-auto`}>
        {HAS.map((h) => <button key={h} type="button" aria-pressed={params.has === h} onClick={() => set({ has: h })} className={`whitespace-nowrap ${SEGMENT} px-3`}>{HAS_LABELS[h]}</button>)}
      </div>
      <label className="flex items-center gap-2 text-[14px] text-[#4A4E55]">
        Sort
        <select value={params.sort} onChange={(e) => set({ sort: e.target.value as EditListParams['sort'] })} aria-label="Sort edits" className={`rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[14px] font-medium text-black ${FOCUS}`}>
          {SORTS.map((s) => <option key={s} value={s}>{SORT_LABELS[s]}</option>)}
        </select>
      </label>
    </div>
  );
}

function ShowsRail({ shows, total, current, pick }: { shows: Array<{ id: string; name: string; edits: number }>; total: number | null; current: string | null; pick: (id: string | null) => void }) {
  return (
    <nav aria-label="Shows" className="lg:sticky lg:top-24 lg:self-start">
      <p className="mb-2 text-[13px] font-medium text-[#6B6F76]">Shows</p>
      <ul className="flex gap-1 overflow-x-auto lg:flex-col">
        {[{ id: null, name: 'All edits', edits: total }, ...shows].map((s) => (
          <li key={s.id ?? 'all'}>
            <button type="button" aria-pressed={current === s.id} onClick={() => pick(s.id)} className={`flex w-full items-center justify-between gap-3 whitespace-nowrap rounded-[10px] px-3 py-2 text-left text-[15px] ${current === s.id ? SELECTED : 'hover:bg-[#F5F6F7]'} ${FOCUS}`}>
              <span className="truncate">{s.name}</span><span className={`tabular-nums text-[13px] ${current === s.id ? 'text-white/70' : 'text-[#6B6F76]'}`}>{s.edits ?? ''}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Pager({ page, limit, total, shown, go }: { page: number; limit: number; total: number; shown: number; go: (page: number) => void }) {
  if (total <= limit && page === 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-[14px] text-[#4A4E55]">
      <span className="tabular-nums" aria-live="polite">{rangeText({ page, limit, total }, shown)}</span>
      <div className="flex gap-2">
        <button type="button" onClick={() => go(page - 1)} disabled={page <= 1} className={BTN_SECONDARY}><ChevronLeft size={15} aria-hidden /> Previous</button>
        <button type="button" onClick={() => go(page + 1)} disabled={(page - 1) * limit + shown >= total} className={BTN_SECONDARY}>Next <ChevronRight size={15} aria-hidden /></button>
      </div>
    </div>
  );
}

export function EditsView({ onSessions }: { /** Switch the Library back to Sessions (the empty state's next step). */ onSessions: () => void }) {
  const { params, set } = useEditParams();
  const { data, q, switching } = useAllEdits(params);
  const actions = useEditActions(q.retry);
  const [problem, setProblem] = useState('');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(id); }, []);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => data?.edits ?? [], [data]);
  const selected = useRowKeys(rows, searchRef, listRef);
  // A page past the end (after deletes) steps back to the last page that has rows.
  useEffect(() => { if (data && data.edits.length === 0 && data.total > 0 && params.page > 1) set({ page: Math.max(1, Math.ceil(data.total / data.limit)) }); });
  const allTotal = data?.shows.reduce((n, s) => n + s.edits, 0) ?? null;

  let body: React.ReactNode;
  if (!data && q.error) body = <LoadFailed error={q.error} what="your edits" onRetry={q.retry} />;
  else if (!data) body = <RowsSkeleton label="Loading your edits" rows={6} />;
  else if (rows.length === 0 && !isFiltered(params) && data.total === 0) {
    body = <EmptyState icon={<Scissors size={20} />} title="No edits yet." body="Open a take in Sessions and press Edit. Every edit you make, in every show, lands here." action={<button type="button" onClick={onSessions} className={BTN_PRIMARY}>Go to sessions</button>} />;
  } else if (rows.length === 0) {
    body = <EmptyState title="Nothing matches that." body="Try another word, or show every edit." action={<button type="button" onClick={() => set({ ...DEFAULT_PARAMS, sort: params.sort })} className={BTN_SECONDARY}>Clear filters</button>} />;
  } else {
    body = (
      <>
        <ul ref={listRef} aria-label="Edits" aria-busy={switching || undefined} className={`-mx-2 space-y-1 transition-opacity ${switching ? 'opacity-60' : ''}`}>
          {rows.map((r, n) => <EditRow key={r.id} row={r} selected={n === selected} now={now} onProblem={setProblem} actions={{
            rename: (name) => actions.rename(r, name), duplicate: () => actions.duplicate(r), remove: () => actions.remove(r), exportAgain: () => actions.exportAgain(r),
          }} />)}
        </ul>
        <Pager page={params.page} limit={data.limit} total={data.total} shown={rows.length} go={(page) => set({ page })} />
      </>
    );
  }

  return (
    <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12">
      <ShowsRail shows={data?.shows ?? []} total={allTotal} current={params.show} pick={(show) => set({ show })} />
      <section aria-label="All my edits" className="min-w-0">
        <Toolbar params={params} set={set} searchRef={searchRef} />
        <div className="mt-5">
          {data && q.error && q.error.kind !== 'offline' && q.error.kind !== 'signed-out' && <StaleNote what="your edits" onRetry={q.retry} busy={q.busy} />}
          {problem && <p role="alert" className="mb-3 text-[14px] text-[#C42A14]">{problem}</p>}
          {body}
        </div>
        {data && data.total > 0 && <p className="mt-6 text-[13px] text-[#6B6F76]">An export is out of date when the edit changed after it was made. <Link href="/dashboard/library?tab=edits&has=outdated" className={`underline underline-offset-2 hover:text-black ${FOCUS}`}>Show those</Link></p>}
      </section>
    </div>
  );
}
