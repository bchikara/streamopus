'use client';

import { useId, useState } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, INPUT } from '../ui';
import { Group, Row, Switch } from './parts';
import { createTier, loadMembers, loadTiers, saveMoneySettings, updateTier, type MemberRow, type MoneySettings, type TierView } from '@/lib/money/api';

/**
 * Memberships in Settings > Tips and members (Patreon's tier editor, YouTube
 * channel memberships' levels): up to five monthly tiers with the price and
 * perks in the creator's words. A tier with members keeps its price (their
 * subscriptions keep theirs; make a new tier for a new price), and is hidden
 * from new members rather than deleted. The members list says who renews when
 * and who has cancelled.
 */

const day = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

function TierForm({ onDone, tier }: { onDone: () => void; tier?: TierView }) {
  const [name, setName] = useState(tier?.name ?? '');
  const [price, setPrice] = useState(tier ? (tier.price / 100).toFixed(2) : '5.00');
  const [currency, setCurrency] = useState(tier?.currency ?? 'usd');
  const [perks, setPerks] = useState(tier?.perks ?? '');
  const [note, setNote] = useState('');
  const ids = useId();
  const locked = Boolean(tier && tier.members > 0);
  const save = async () => {
    const body = { name: name.trim(), perks: perks.trim(), ...(locked ? {} : { price: Math.round(Number(price) * 100), currency }) };
    const r = await (tier ? updateTier(tier.id, body) : createTier({ ...body, price: Math.round(Number(price) * 100), currency })).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) onDone(); else setNote(r.message);
  };
  return (
    <form className="space-y-2 px-5 py-4" onSubmit={(e) => { e.preventDefault(); void save(); }} data-tier-form>
      <div className="flex flex-wrap gap-2">
        <input aria-label="Tier name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={`${INPUT} min-w-0 flex-1`} placeholder="Backstage" required />
        <input aria-label="Monthly price" inputMode="decimal" value={price} disabled={locked} onChange={(e) => setPrice(e.target.value)} className={`${INPUT} w-[100px]`} />
        <select aria-label="Tier currency" value={currency} disabled={locked} onChange={(e) => setCurrency(e.target.value)} className={`${INPUT} w-auto`}>
          {['usd', 'eur', 'gbp', 'cad', 'aud'].map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}
        </select>
      </div>
      <label htmlFor={`${ids}-p`} className="block text-[14px] text-[#4A4E55]">Perks, in your words</label>
      <textarea id={`${ids}-p`} value={perks} maxLength={600} rows={2} onChange={(e) => setPerks(e.target.value)} className={INPUT} placeholder="Members-only replays, a badge in chat" />
      {locked && <p className="text-[13px] text-[#6B6F76]">This tier has members, so its price stays. Make a new tier for a new price.</p>}
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onDone} className={BTN_SECONDARY}>Cancel</button><button type="submit" className={BTN_PRIMARY_SM}>Save tier</button></div>
    </form>
  );
}

function TierRow({ t, retry }: { t: TierView; retry: () => void }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <TierForm tier={t} onDone={() => { setEditing(false); retry(); }} />;
  const archive = async (archived: boolean) => { await updateTier(t.id, { archived }).catch(() => undefined); retry(); };
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" data-tier-row={t.name}>
      <div className="min-w-0 max-w-[460px]">
        <p className="text-[15px]"><span className="font-semibold">{t.name}</span> · {t.priceText} a month · {t.members} member{t.members === 1 ? '' : 's'} {t.archived && <span className={CHIP}>Hidden from new members</span>}</p>
        {t.perks && <p className="text-[14px] text-[#4A4E55]">{t.perks}</p>}
      </div>
      <span className="flex gap-2">
        <button type="button" onClick={() => setEditing(true)} className={BTN_SECONDARY}>Edit</button>
        <button type="button" onClick={() => void archive(!t.archived)} className={BTN_SECONDARY}>{t.archived ? 'Offer again' : 'Hide'}</button>
      </span>
    </div>
  );
}

function Members({ rows, active }: { rows: MemberRow[]; active: number }) {
  return (
    <Group title={`Members (${active} active)`}>
      {rows.length === 0 ? <p className="px-5 py-4 text-[15px] text-[#4A4E55]">No members yet.</p> : rows.map((m) => (
        <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[14px]" data-member-row={m.email}>
          <span className="min-w-0"><span className="font-medium">{m.name || m.email}</span> <span className="text-[#4A4E55]">{m.email} · {m.tier}</span></span>
          <span className="text-[#4A4E55]">{m.status === 'canceled' || m.status === 'expired' ? 'Ended' : m.ending ? `Ends ${day(m.renews)}` : m.status === 'past_due' ? 'Payment failed, retrying' : `Renews ${day(m.renews)}`}</span>
        </div>
      ))}
    </Group>
  );
}

export function TiersPart({ s, onSaved }: { s: MoneySettings; onSaved: (s: MoneySettings) => void }) {
  const tiers = useApiData<TierView[]>('money-tiers', () => loadTiers());
  const members = useApiData<{ members: MemberRow[]; active: number }>('money-members', () => loadMembers(), { pollMs: 30_000 });
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState('');
  const live = (tiers.data ?? []).filter((t) => !t.archived).length;
  const toggle = async (v: boolean) => {
    setNote('');
    const r = await saveMoneySettings({ members: { enabled: v } }).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) onSaved(r.value); else setNote(r.message);
  };
  return (
    <div className="space-y-6">
      <Group title="Memberships">
        <Row title="Memberships" hint={`Fans pay monthly for members-only shows, replays and a badge in chat. They cancel in one click and keep access to the end of the month. Cue keeps ${s.memberFeePercent}%.`}>
          <Switch label="Memberships" on={s.members.enabled} disabled={!s.ready && !s.members.enabled} onChange={(v) => void toggle(v)} />
        </Row>
        {(tiers.data ?? []).map((t) => <TierRow key={t.id} t={t} retry={tiers.retry} />)}
        {adding ? <TierForm onDone={() => { setAdding(false); tiers.retry(); }} />
          : <div className="px-5 py-4"><button type="button" disabled={live >= 5} onClick={() => setAdding(true)} className={BTN_SECONDARY}>New tier</button></div>}
      </Group>
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
      {members.data && <Members rows={members.data.members} active={members.data.active} />}
    </div>
  );
}
