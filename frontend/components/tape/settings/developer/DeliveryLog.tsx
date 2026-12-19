'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, RotateCw } from 'lucide-react';
import { BTN_SECONDARY, FOCUS_INSET } from '../../ui';
import { LinesSkeleton } from '../../states/Skeleton';
import { getDeliveries, resendDelivery } from '@/lib/developer/api';
import { attemptLine, deliveryLine, prettyPayload, type DeliveryView } from '@/lib/developer/view';

/**
 * An endpoint's delivery log. Stripe's webhook event view: each delivery
 * opens in place to show the exact body sent, every attempt with its answer,
 * and Resend. Resend sends the same event (same event id, same body, signed
 * afresh) once more, so a receiver that dedupes by id sees a repeat, never a
 * new event; the new attempt joins the list marked "Resent" and the row
 * refreshes by itself. No dialog and no confirm: resending is safe by design.
 */

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Delivery({ endpointId, d, now, onResent }: { endpointId: string; d: DeliveryView; now: number; onResent: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const resend = async () => {
    setBusy(true); setNote('');
    const r = await resendDelivery(endpointId, d.id);
    setBusy(false);
    if (r.ok) { setNote('Resent. The answer shows here in a moment.'); onResent(); } else setNote(r.message);
  };
  return (
    <li data-testid="delivery-row">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-[13px] hover:bg-[#F6F7F8] ${FOCUS_INSET}`}>
        <span className="flex items-center gap-1.5 font-mono"><ChevronDown size={14} aria-hidden className={`transition-transform ${open ? 'rotate-180' : ''}`} />{d.eventType}</span>
        <span className={d.status === 'failed' ? 'text-[#FF3B1F]' : 'text-[#4A4E55]'}>{deliveryLine(d, now)}</span>
        <span className="text-[#6B6F76]">{when(d.createdAt)}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-[#E3E5E8] bg-[#F6F7F8] px-3 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] text-[#4A4E55]">Event <code className="font-mono text-black">{d.eventId}</code></p>
            <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => { void resend(); }}>
              <RotateCw size={14} aria-hidden className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />Resend
            </button>
          </div>
          {note && <p role="status" className="text-[13px] text-[#4A4E55]">{note}</p>}
          <ul className="space-y-0.5 text-[13px] text-[#4A4E55]" aria-label="Attempts">
            {d.attempts.map((a, i) => <li key={`${a.at}-${i}`}><span className="text-[#6B6F76]">{when(a.at)}</span> · {attemptLine(a)}</li>)}
          </ul>
          <div className="space-y-1">
            <p className="text-[13px] font-medium">Body sent</p>
            <pre className="max-h-64 overflow-auto rounded-[10px] border border-[#E3E5E8] bg-white p-3 font-mono text-[12px] leading-relaxed text-black" data-testid="delivery-payload">{prettyPayload(d.payload)}</pre>
          </div>
          {d.lastResponse && (
            <div className="space-y-1">
              <p className="text-[13px] font-medium">Last answer</p>
              <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-[10px] border border-[#E3E5E8] bg-white p-3 font-mono text-[12px] text-[#4A4E55]">{d.lastResponse}</pre>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function DeliveryLog({ endpointId, version }: { endpointId: string; version: number }) {
  const [rows, setRows] = useState<DeliveryView[] | null>(null);
  const [problem, setProblem] = useState('');
  const [bump, setBump] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => void getDeliveries(endpointId).then((r) => { if (!alive) return; if (r.ok) { setRows(r.value); setProblem(''); } else setProblem(r.message); });
    load();
    // Refresh while a delivery is still on its way, so a test send's or a resend's answer appears by itself.
    const t = setInterval(load, 4000);
    return () => { alive = false; clearInterval(t); };
  }, [endpointId, version, bump]);
  if (problem) return <p className="text-[13px] text-[#4A4E55]">{problem}</p>;
  if (!rows) return <LinesSkeleton label="Loading deliveries" lines={2} />;
  if (!rows.length) return <p className="text-[13px] text-[#6B6F76]">Nothing sent yet. Send a test event to try the endpoint.</p>;
  const now = Date.now();
  return (
    <ul className="divide-y divide-[#E3E5E8] overflow-hidden rounded-[12px] border border-[#E3E5E8] bg-white" aria-label="Recent deliveries">
      {rows.slice(0, 20).map((d) => <Delivery key={d.id} endpointId={endpointId} d={d} now={now} onResent={() => setTimeout(() => setBump((b) => b + 1), 1500)} />)}
    </ul>
  );
}
