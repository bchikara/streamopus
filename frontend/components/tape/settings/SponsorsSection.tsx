'use client';

import { useId, useState } from 'react';
import { Plus } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CARD_NEW, CHIP, INPUT, LIST_CARD } from '../ui';
import { Group } from './parts';
import { createDeal, deleteDeal, loadDeals, updateDeal, type DealFields, type DealsList, type DealView } from '@/lib/money/sponsors';

/**
 * Settings > Sponsors: the brand-deal tracker creators keep in a
 * spreadsheet or a Notion board (brand, deliverables, due date, fee, paid),
 * with Linear's due-date states (overdue in red, due soon) and one click to
 * mark paid. A deal names the shows it covers: every post made from them
 * carries "#ad Paid partnership with <brand>" and the sponsor's link
 * (the FTC's clear-and-conspicuous rule, Instagram's paid partnership label).
 */

const CURRENCIES = ['usd', 'eur', 'gbp', 'cad', 'aud'];
const STATE: Record<DealView['state'], { label: string; cls: string }> = {
  paid: { label: 'Paid', cls: CHIP },
  overdue: { label: 'Overdue', cls: `${CHIP} !border-[#FF3B1F] !text-[#C42A14]` },
  'due-soon': { label: 'Due soon', cls: CHIP },
  open: { label: 'Open', cls: CHIP },
};
const day = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');

function DealForm({ deal, shows, onDone }: { deal?: DealView; shows: DealsList['shows']; onDone: () => void }) {
  const [f, setF] = useState<DealFields & { amountText: string }>({
    brand: deal?.brand ?? '', deliverables: deal?.deliverables ?? '', dueAt: deal?.dueAt ? new Date(deal.dueAt).toISOString().slice(0, 10) : null,
    amount: deal?.amount ?? 0, amountText: deal?.amount ? (deal.amount / 100).toFixed(2) : '', currency: deal?.currency ?? 'usd', link: deal?.link ?? '', sessionIds: deal?.shows.map((s) => s.id) ?? [],
  });
  const [note, setNote] = useState('');
  const ids = useId();
  const set = (p: Partial<typeof f>) => setF((c) => ({ ...c, ...p }));
  const save = async () => {
    const { amountText, ...rest } = f;
    const body = { ...rest, brand: f.brand.trim(), amount: amountText ? Math.round(Number(amountText) * 100) : 0, dueAt: f.dueAt || null };
    const r = await (deal ? updateDeal(deal.id, body) : createDeal(body)).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) onDone(); else setNote(r.message);
  };
  return (
    <form className="space-y-2 px-5 py-4" onSubmit={(e) => { e.preventDefault(); void save(); }} data-deal-form>
      <div className="flex flex-wrap gap-2">
        <input aria-label="Brand" value={f.brand} maxLength={80} required onChange={(e) => set({ brand: e.target.value })} className={`${INPUT} min-w-0 flex-1`} placeholder="Brand" />
        <input aria-label="Due date" type="date" value={f.dueAt ?? ''} onChange={(e) => set({ dueAt: e.target.value || null })} className={`${INPUT} w-auto`} />
        <input aria-label="Fee" inputMode="decimal" value={f.amountText} onChange={(e) => set({ amountText: e.target.value })} className={`${INPUT} w-[110px]`} placeholder="Fee" />
        <select aria-label="Fee currency" value={f.currency} onChange={(e) => set({ currency: e.target.value })} className={`${INPUT} w-auto`}>{CURRENCIES.map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select>
      </div>
      <label htmlFor={`${ids}-d`} className="block text-[14px] text-[#4A4E55]">Deliverables, in your words</label>
      <textarea id={`${ids}-d`} value={f.deliverables} maxLength={1000} rows={2} onChange={(e) => set({ deliverables: e.target.value })} className={INPUT} placeholder="60 second read in episode 12, two Shorts, link in the description" />
      <input aria-label="Sponsor link" value={f.link} maxLength={500} onChange={(e) => set({ link: e.target.value })} className={INPUT} placeholder="https://sponsor.example/your-code" />
      {shows.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="text-[14px] text-[#4A4E55]">Shows it covers (their posts get #ad and the link)</legend>
          <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
            {shows.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-[14px]">
                <input type="checkbox" className="h-4 w-4 accent-black" checked={f.sessionIds.includes(s.id)} onChange={(e) => set({ sessionIds: e.target.checked ? [...f.sessionIds, s.id] : f.sessionIds.filter((x) => x !== s.id) })} />
                {s.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onDone} className={BTN_SECONDARY}>Cancel</button><button type="submit" className={BTN_PRIMARY_SM}>Save deal</button></div>
    </form>
  );
}

function DealRow({ d, shows, retry }: { d: DealView; shows: DealsList['shows']; retry: () => void }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <li><DealForm deal={d} shows={shows} onDone={() => { setEditing(false); retry(); }} /></li>;
  const act = async (p: Parameters<typeof updateDeal>[1]) => { await updateDeal(d.id, p).catch(() => undefined); retry(); };
  const s = STATE[d.state];
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" data-deal-row={d.brand}>
      <div className="min-w-0 max-w-[460px]">
        <p className="text-[15px]"><span className="font-semibold">{d.brand}</span>{d.amountText && ` · ${d.amountText}`}{d.dueAt && ` · due ${day(d.dueAt)}`} <span className={s.cls} data-deal-state>{s.label}</span> {d.archived && <span className={CHIP}>Archived</span>}</p>
        {d.deliverables && <p className="whitespace-pre-line text-[14px] text-[#2B2E33]">{d.deliverables}</p>}
        <p className="text-[13px] text-[#4A4E55]">{d.shows.length ? `Covers ${d.shows.map((x) => x.name).join(', ')}` : 'No shows chosen: posts are not tagged'}{d.link ? ` · ${d.link}` : ''}</p>
      </div>
      <span className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void act({ paid: !d.paid })} className={d.paid ? BTN_SECONDARY : BTN_PRIMARY_SM} data-deal-paid>{d.paid ? 'Mark unpaid' : 'Mark paid'}</button>
        <button type="button" onClick={() => setEditing(true)} className={BTN_SECONDARY}>Edit</button>
        <button type="button" onClick={() => void act({ archived: !d.archived })} className={BTN_SECONDARY}>{d.archived ? 'Restore' : 'Archive'}</button>
        {d.archived && <button type="button" onClick={() => { void deleteDeal(d.id).then(retry); }} className={BTN_SECONDARY}>Delete</button>}
      </span>
    </li>
  );
}

export function SponsorsSection() {
  const { data, error, loading, retry } = useApiData<DealsList>('money-sponsors', () => loadDeals());
  const [adding, setAdding] = useState(false);
  if (loading && !data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your deals" lines={3} /></div>;
  if (!data) return error ? <LoadFailed error={error} what="your sponsor deals" onRetry={retry} /> : null;
  return (
    <Group title="Sponsor deals">
      <p className="px-5 pt-4 text-[14px] text-[#4A4E55]">Track each brand deal here. Posts from the shows a deal covers, and from edits with a sponsor-read marker, get &quot;#ad Paid partnership&quot; and the sponsor&apos;s link, so every platform shows the disclosure. You can reword it, not remove it.</p>
      {data.deals.length === 0 && !adding && <p className="px-5 py-3 text-[15px] text-[#4A4E55]" data-deals-empty>No deals yet.</p>}
      {data.deals.length > 0 && <ul className={`${LIST_CARD} !rounded-none !border-0`}>{data.deals.map((d) => <DealRow key={d.id} d={d} shows={data.shows} retry={retry} />)}</ul>}
      {adding
        ? <DealForm shows={data.shows} onDone={() => { setAdding(false); retry(); }} />
        : <div className="px-5 py-4"><button type="button" onClick={() => setAdding(true)} className={`${CARD_NEW} flex w-full items-center justify-center gap-2 py-4 text-[15px] font-medium`} data-new-deal><Plus size={16} aria-hidden /> New deal</button></div>}
    </Group>
  );
}
