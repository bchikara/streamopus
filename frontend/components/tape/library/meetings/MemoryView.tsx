'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import { EmptyState } from '../../states/EmptyState';
import { LoadFailed } from '../../states/LoadFailed';
import { RowsSkeleton } from '../../states/Skeleton';
import { BTN_DANGER_SM, BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../../ui';
import { filterMemory, groupByPerson, MEMORY_FILTERS, MEMORY_TEXT_MAX, type MemoryFilter, type MemoryItem } from '@/lib/meeting/memory';
import { MemoryRow } from './MemoryRow';
import { useMemory, type MemoryApi } from './useMemory';

/**
 * Meetings > Memory (tracker mtg-memory): everything Cue keeps across your
 * meetings, and the controls over it. Pattern from ChatGPT's memory
 * management (one switch, a plain list you correct or forget line by line,
 * "forget everything" behind a second press) cut the way Fathom and Granola
 * cut meeting output (open action items, decisions) with Mem's people
 * grouping. Private: the page says so once, and nothing here is shared.
 */

function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} data-testid="memory-switch"
      className={`relative h-6 w-11 shrink-0 rounded-full border-[1.5px] border-black transition-colors ${on ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}>
      <span aria-hidden className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-black transition-transform ${on ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
      <span className="sr-only">Remember new meetings</span>
    </button>
  );
}

function AddNote({ add }: { add: MemoryApi['add'] }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await add(text.trim())) setText('');
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex items-center gap-2">
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={MEMORY_TEXT_MAX} placeholder="Remember something, e.g. Sam prefers async updates"
        aria-label="Something to remember" className={`${INPUT} min-w-0 flex-1`} data-testid="memory-add-input" />
      <button type="submit" disabled={!text.trim() || busy} className={BTN_PRIMARY_SM} data-testid="memory-add">Remember</button>
    </form>
  );
}

function ForgetAll({ forgetAll, count }: { forgetAll: MemoryApi['forgetAll']; count: number }) {
  const [asking, setAsking] = useState(false);
  if (!count) return null;
  if (!asking) return <button type="button" onClick={() => setAsking(true)} className={BTN_SECONDARY} data-testid="memory-forget-all">Forget everything</button>;
  return (
    <span className="flex flex-wrap items-center gap-2 text-[14px]">
      Forget all {count} things and keep these meetings out of memory?
      <button type="button" onClick={() => { void forgetAll().then(() => setAsking(false)); }} className={BTN_DANGER_SM} data-testid="memory-forget-all-confirm">Forget</button>
      <button type="button" onClick={() => setAsking(false)} className={BTN_SECONDARY} autoFocus>Keep</button>
    </span>
  );
}

function Rows({ rows, m }: { rows: MemoryItem[]; m: MemoryApi }) {
  return (
    <ul className={LIST_CARD}>
      {rows.map((i) => <MemoryRow key={i.id} item={i} onEdit={m.edit} onForget={(id) => void m.forget(id)} />)}
    </ul>
  );
}

function Results({ items, filter, needle, m }: { items: MemoryItem[]; filter: MemoryFilter; needle: string; m: MemoryApi }) {
  const rows = useMemo(() => filterMemory(items, filter, needle), [items, filter, needle]);
  const groups = useMemo(() => (filter === 'people' ? groupByPerson(rows) : []), [rows, filter]);
  if (!items.length) {
    return <EmptyState title="Nothing remembered yet." body="When a meeting you host ends, its decisions, action items and what people said about themselves land here. Only you see them." />;
  }
  if (!rows.length) return <EmptyState title={needle ? 'Nothing matches that.' : filter === 'open' ? 'No open items.' : 'Nothing here yet.'} body={needle ? 'Try another word.' : 'Pick another view above.'} />;
  if (filter !== 'people') return <Rows rows={rows} m={m} />;
  return (
    <div className="space-y-6">
      {groups.map((g) => (
        <section key={g.key} aria-label={g.name}>
          <h3 className="mb-2 font-tape-display text-[18px] font-medium">{g.name}</h3>
          <Rows rows={g.items} m={m} />
        </section>
      ))}
    </div>
  );
}

export function MemoryView() {
  const m = useMemory();
  const [filter, setFilter] = useState<MemoryFilter>('open');
  const [needle, setNeedle] = useState('');
  const d = m.q.data;
  if (m.q.error && !d) return <LoadFailed error={m.q.error} what="your memory" onRetry={m.q.retry} />;
  if (!d) return <RowsSkeleton label="Loading your memory" rows={4} />;
  return (
    <section aria-label="Memory" data-testid="memory-view">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-[#F6F7F8] px-4 py-3">
        <div className="min-w-0">
          <p className="text-[15px] font-medium">Remember new meetings</p>
          <p className="text-[13px] text-[#4A4E55]">{d.enabled
            ? 'Meetings you host are remembered when they end. Only you see your memory; it shows you what happened last time before your next meeting.'
            : 'Off. Nothing new is remembered and nothing is shown before meetings. What is below stays until you forget it.'}</p>
        </div>
        <Switch on={d.enabled} onChange={(v) => void m.setOn(v)} />
      </div>
      <div className="mt-4"><AddNote add={m.add} /></div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Show" className={SEGMENTED}>
          {MEMORY_FILTERS.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} onClick={() => setFilter(f.id)} className={SEGMENT} data-testid={`memory-filter-${f.id}`}>{f.label}</button>
          ))}
        </div>
        <label className="flex min-w-[200px] max-w-[320px] flex-1 items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[15px] focus-within:shadow-[0_0_0_3px_#C7F000]">
          <Search size={16} className="text-[#6B6F76]" aria-hidden />
          <input value={needle} onChange={(e) => setNeedle(e.target.value)} placeholder="Search memory" aria-label="Search memory" className="w-full min-w-0 bg-transparent outline-none placeholder:text-[#6B6F76]" />
        </label>
      </div>
      {m.problem && <p role="status" className="mt-3 text-[14px] text-[#4A4E55]" data-testid="memory-problem">{m.problem}</p>}
      <div className="mt-4"><Results items={d.items} filter={filter} needle={needle} m={m} /></div>
      <div className="mt-6 flex justify-end"><ForgetAll forgetAll={m.forgetAll} count={d.items.length} /></div>
    </section>
  );
}
