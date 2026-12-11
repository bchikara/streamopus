'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Copy, ExternalLink } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_DANGER_SM, BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, INPUT, LIST_CARD } from '../ui';
import { Group, Row, Switch } from './parts';
import { TiersPart } from './TiersPart';
import { comingSoonLine } from '@/lib/availability';
import { loadMoneySettings, loadTips, money, refundTip, saveMoneySettings, type MoneySettings, type TipRow, type TipsList } from '@/lib/money/api';

/**
 * Settings > Tips and members (Ko-fi's and Buy Me a Coffee's dashboards,
 * Patreon's tier editor): switches for tips and memberships, the preset
 * amounts, whether tips go to the studio's alerts, the public page link, and
 * every tip with totals (all time and last 30 days, after Cue's fee) and a
 * two-step Refund. Turning money on needs Stripe connected in Get paid; until
 * then the switches say so instead of failing on save.
 */

const CURRENCIES = ['usd', 'eur', 'gbp', 'cad', 'aud'];

function Amounts({ s, onSaved }: { s: MoneySettings; onSaved: (s: MoneySettings) => void }) {
  const [vals, setVals] = useState(() => s.tips.presets.map((p) => (p / 100).toFixed(2)));
  const [currency, setCurrency] = useState(s.tips.currency);
  const [note, setNote] = useState('');
  useEffect(() => { setVals(s.tips.presets.map((p) => (p / 100).toFixed(2))); setCurrency(s.tips.currency); }, [s.tips.presets, s.tips.currency]);
  const save = async () => {
    const presets = vals.map((v) => Math.round(Number(v) * 100)).filter((n) => Number.isFinite(n) && n > 0);
    const r = await saveMoneySettings({ tips: { presets, currency } }).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) { onSaved(r.value); setNote('Saved'); } else setNote(r.message);
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      {vals.map((v, i) => (
        <input key={i} aria-label={`Amount ${i + 1}`} inputMode="decimal" value={v} onChange={(e) => setVals((cur) => cur.map((x, j) => (j === i ? e.target.value : x)))} className={`${INPUT} w-[90px]`} />
      ))}
      {vals.length < 4 && <button type="button" onClick={() => setVals((cur) => [...cur, ''])} className={BTN_SECONDARY}>Add</button>}
      <select aria-label="Tip currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={`${INPUT} w-auto`}>
        {CURRENCIES.map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}
      </select>
      <button type="button" onClick={() => void save()} className={BTN_PRIMARY_SM}>Save</button>
      {note && <p role="status" className="w-full text-[14px] text-[#4A4E55]">{note}</p>}
    </div>
  );
}

function PageLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a href={url} target="_blank" rel="noreferrer" className={BTN_SECONDARY}><ExternalLink size={15} /> Open</a>
      <button type="button" onClick={() => { void navigator.clipboard?.writeText(url).then(() => setCopied(true)); }} className={BTN_SECONDARY}><Copy size={15} /> {copied ? 'Copied' : 'Copy link'}</button>
    </div>
  );
}

function RefundButton({ t, onDone }: { t: TipRow; onDone: () => void }) {
  const [armed, setArmed] = useState(false);
  const [note, setNote] = useState('');
  if (!t.refundable) return null;
  const go = async () => {
    const r = await refundTip(t.id).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) onDone(); else { setNote(r.message); setArmed(false); }
  };
  return (
    <span className="flex items-center gap-2">
      {armed
        ? <><button type="button" onClick={() => void go()} className={BTN_DANGER_SM}>Refund {money(t.amount, t.currency)}</button><button type="button" autoFocus onClick={() => setArmed(false)} className={BTN_SECONDARY}>Keep</button></>
        : <button type="button" onClick={() => setArmed(true)} className={BTN_SECONDARY}>Refund</button>}
      {note && <span role="status" className="text-[13px] text-[#C42A14]">{note}</span>}
    </span>
  );
}

const STATUS_LABEL: Record<string, string> = { paid: 'Paid', refunded: 'Refunded', disputed: 'Disputed' };

function TipsList({ list, retry }: { list: TipsList; retry: () => void }) {
  const totals = Object.entries(list.totals);
  return (
    <Group title="Tips received">
      {totals.length > 0 && (
        <div className="flex flex-wrap gap-x-8 gap-y-2 px-5 py-4" data-tip-totals>
          {totals.map(([cur, t]) => (
            <p key={cur} className="text-[15px]"><span className="font-semibold">{money(t.all.net, cur)}</span> to you from {t.all.count} tip{t.all.count === 1 ? '' : 's'} <span className="text-[#4A4E55]">({money(t.month.net, cur)} in the last 30 days, after Cue&apos;s fee)</span></p>
          ))}
        </div>
      )}
      {list.tips.length === 0 ? <p className="px-5 py-4 text-[15px] text-[#4A4E55]">No tips yet. Share your page, and the Tip button shows on your watch and replay pages.</p> : (
        <ul className={`${LIST_CARD} !rounded-none !border-0`}>
          {list.tips.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" data-tip-row={t.name}>
              <div className="min-w-0 max-w-[460px]">
                <p className="text-[15px]"><span className="font-semibold">{money(t.amount, t.currency)}</span> from {t.name} <span className="text-[13px] text-[#4A4E55]">· {new Date(t.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span></p>
                {t.message && <p className="break-words text-[14px] text-[#2B2E33]">{t.message}</p>}
              </div>
              <span className="flex items-center gap-2">{t.status !== 'paid' && <span className={CHIP}>{STATUS_LABEL[t.status] ?? t.status}</span>}<RefundButton t={t} onDone={retry} /></span>
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}

function TipsPart({ s, setS }: { s: MoneySettings; setS: (s: MoneySettings) => void }) {
  const { data: list, retry } = useApiData<TipsList>('money-tips', () => loadTips(), { pollMs: 20_000 });
  const [note, setNote] = useState('');
  const toggle = async (patch: Parameters<typeof saveMoneySettings>[0]) => {
    setNote('');
    const r = await saveMoneySettings(patch).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) setS(r.value); else setNote(r.message);
  };
  return (
    <div className="space-y-6">
      <Group title="Tips">
        <Row title="Tips" hint={`Viewers tip from your watch, replay and embed pages and your page. Cue keeps ${s.tipFeePercent}%; Stripe's card fee comes out of your payout.`}>
          <Switch label="Tips" on={s.tips.enabled} disabled={!s.ready && !s.tips.enabled} onChange={(v) => void toggle({ tips: { enabled: v } })} />
        </Row>
        <Row title="Tip amounts" hint="Up to four buttons; viewers can also type their own amount (1.00 to 500.00)." stack><Amounts s={s} onSaved={setS} /></Row>
        <Row title="Tips in the studio" hint="A tip during a live show plays on your Alerts card and, with an Alerts source in the scene, on stream. Blocked words in messages are masked.">
          <Switch label="Tips in the studio" on={s.tips.alerts} onChange={(v) => void toggle({ tips: { alerts: v } })} />
        </Row>
        <Row title="Your page" hint="Tips and memberships in one place. Put it in your podcast show notes and bio."><PageLink url={s.pageUrl} /></Row>
      </Group>
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
      {list && <TipsList list={list} retry={retry} />}
      <TiersPart s={s} onSaved={setS} />
    </div>
  );
}

export function MoneySection() {
  const { data, error, loading, retry } = useApiData<MoneySettings>('money-settings', () => loadMoneySettings());
  const [s, setS] = useState<MoneySettings | null>(null);
  useEffect(() => { if (data) setS(data); }, [data]);
  if (loading && !s) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading tips and members" lines={3} /></div>;
  if (!s) return error ? <LoadFailed error={error} what="your tips and members" onRetry={retry} /> : null;
  if (!s.setUp) return <Group><Row title="Tips and members" hint={comingSoonLine('Tips and memberships')}><span className={CHIP}>Coming soon</span></Row></Group>;
  return (
    <div className="space-y-6">
      {!s.ready && <p className="text-[15px] text-[#4A4E55]">Connect Stripe in <Link href="/dashboard/settings?s=payouts" className="font-medium text-black underline underline-offset-2">Get paid</Link> first. Money goes straight to your own Stripe account.</p>}
      <TipsPart s={s} setS={setS} />
    </div>
  );
}
