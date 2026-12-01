'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, ICON_BTN_SM, INPUT, LIST_CARD } from '../../ui';
import type { Distribution, Funding, Txt } from '@/lib/podcast/distributionState';
import { distributionApi } from '@/lib/podcast/distribution';

/**
 * Podcasting 2.0 extras in the feed: support links (podcast:funding, shown as
 * a "Support" button in apps like Fountain and Podverse) and verification
 * text (podcast:txt, where a service asks you to paste a token to prove the
 * feed is yours). A settings card with rows added in place and saved
 * together, like Linear's and Stripe's link lists. At most 4 of each.
 */

const MAX = 4;

function Rows<T>({ label, rows, set, blank, render }: { label: string; rows: T[]; set: (r: T[]) => void; blank: T; render: (row: T, i: number, change: (p: Partial<T>) => void) => React.ReactNode }) {
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="flex items-end gap-2">
          <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">{render(row, i, (p) => set(rows.map((r, j) => (j === i ? { ...r, ...p } : r))))}</div>
          <button type="button" aria-label={`Remove ${label} ${i + 1}`} onClick={() => set(rows.filter((_, j) => j !== i))} className={ICON_BTN_SM}><X size={15} aria-hidden /></button>
        </div>
      ))}
      {rows.length < MAX && <button type="button" onClick={() => set([...rows, blank])} className={BTN_SECONDARY}><Plus size={14} aria-hidden /> Add {label}</button>}
    </div>
  );
}

const field = (id: string, label: string, input: React.ReactNode) => <div className="min-w-0"><label htmlFor={id} className="mb-1 block text-[13px] font-medium">{label}</label>{input}</div>;

export function FeedExtras({ podcastId, data, onData }: { podcastId: string; data: Distribution; onData: (d: Distribution) => void }) {
  const [funding, setFunding] = useState<Funding[]>(data.funding);
  const [txt, setTxt] = useState<Txt[]>(data.txt);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await distributionApi.extras(podcastId, { funding, txt });
    setBusy(false);
    if (r.ok) { onData(r.body.distribution); setStatus('Saved. Apps see it the next time they check the feed.'); } else setStatus(r.message);
  };
  return (
    <section aria-labelledby="dist-extras">
      <h3 id="dist-extras" className="font-tape-display text-[22px] font-medium">Support links and verification</h3>
      <form onSubmit={save} className={`mt-3 ${LIST_CARD}`}>
        <div className="space-y-2 p-4">
          <p className="text-[15px] font-medium">Support links</p>
          <p className="text-[13px] text-[#4A4E55]">Shown as a Support button in apps that read Podcasting 2.0 tags.</p>
          <Rows label="support link" rows={funding} set={(r) => { setFunding(r); setStatus(''); }} blank={{ url: '', text: '' }} render={(row, i, change) => (
            <>
              {field(`dist-fund-text-${i}`, 'Label', <input id={`dist-fund-text-${i}`} maxLength={128} placeholder="Support the show" value={row.text} onChange={(e) => change({ text: e.target.value })} className={INPUT} />)}
              {field(`dist-fund-url-${i}`, 'Link', <input id={`dist-fund-url-${i}`} type="url" placeholder="https://" value={row.url} onChange={(e) => change({ url: e.target.value })} className={INPUT} />)}
            </>
          )} />
        </div>
        <div className="space-y-2 p-4">
          <p className="text-[15px] font-medium">Verification text</p>
          <p className="text-[13px] text-[#4A4E55]">When a service asks you to add a code to your feed, paste it here. Purpose is optional, often &quot;verify&quot;.</p>
          <Rows label="verification text" rows={txt} set={(r) => { setTxt(r); setStatus(''); }} blank={{ value: '', purpose: '' }} render={(row, i, change) => (
            <>
              {field(`dist-txt-purpose-${i}`, 'Purpose', <input id={`dist-txt-purpose-${i}`} maxLength={128} placeholder="verify" value={row.purpose ?? ''} onChange={(e) => change({ purpose: e.target.value })} className={INPUT} />)}
              {field(`dist-txt-value-${i}`, 'Text', <input id={`dist-txt-value-${i}`} maxLength={4000} value={row.value} onChange={(e) => change({ value: e.target.value })} className={INPUT} />)}
            </>
          )} />
        </div>
        <div className="flex flex-wrap items-center gap-3 p-4">
          <button type="submit" disabled={busy} className={BTN_PRIMARY_SM}>{busy ? 'Saving' : 'Save'}</button>
          <p role="status" className="text-[14px] text-[#4A4E55]">{status}</p>
        </div>
      </form>
    </section>
  );
}
