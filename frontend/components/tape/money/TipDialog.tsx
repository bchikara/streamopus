'use client';

import { useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, SEGMENT } from '../ui';
import { loadCreatorPage, money, startTip, type CreatorPage, type TipRequest } from '@/lib/money/api';

/**
 * The tip dialog (YouTube Super Chat, Ko-fi, Buy Me a Coffee): the creator's
 * preset amounts as one row of choices plus Other, an optional name and
 * message, and one button with the amount on it. Payment happens on
 * Stripe's page in a new tab, so the show keeps playing behind (Super
 * Chat never leaves the video); if the browser blocks the tab, this tab goes
 * there instead. The amount typed here is only a request: the server checks
 * it against the creator's settings before anything is charged.
 */

const NAME_MAX = 40;
const MESSAGE_MAX = 200;

export interface TipSource { watch?: string; kind?: 'embed' }

function parseCustom(v: string): number | null {
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

function useCreator(publicId: string, open: boolean): { page: CreatorPage | null; failed: boolean } {
  const [page, setPage] = useState<CreatorPage | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open || page) return;
    let live = true;
    loadCreatorPage(publicId).then((p) => { if (live) setPage(p); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [open, page, publicId]);
  return { page, failed };
}

/** Opens Stripe in a new tab when it can; the tab is opened inside the click so pop-up blockers allow it. */
async function payInNewTab(publicId: string, body: TipRequest): Promise<{ ok: true; sameTab: boolean } | { ok: false; message: string }> {
  const tab = typeof window !== 'undefined' ? window.open('', '_blank') : null;
  const r = await startTip(publicId, body).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
  if (!r.ok) { tab?.close(); return r; }
  if (tab) { tab.location.href = r.value; return { ok: true, sameTab: false }; }
  window.location.assign(r.value);
  return { ok: true, sameTab: true };
}

export function TipDialog({ open, onClose, publicId, host, source }: { open: boolean; onClose: () => void; publicId: string; host: string; source?: TipSource }) {
  const { page, failed } = useCreator(publicId, open);
  const [pick, setPick] = useState<number | 'other' | null>(null);
  const [custom, setCustom] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const ids = useId();
  const presets = page?.tips.presets ?? [];
  const currency = page?.tips.currency ?? 'usd';
  const chosen = pick === 'other' ? parseCustom(custom) : pick ?? presets[1] ?? presets[0] ?? null;
  const send = async () => {
    if (!chosen) { setNote({ tone: 'bad', text: 'Choose an amount.' }); return; }
    setBusy(true); setNote(null);
    const r = await payInNewTab(publicId, { amount: chosen, name: name.trim(), message: message.trim(), source });
    setBusy(false);
    setNote(r.ok ? { tone: 'ok', text: 'Finish on the Stripe page that just opened. Thank you!' } : { tone: 'bad', text: r.message });
  };
  const closed = page && (!page.open || !page.tips.on);
  return (
    <Modal open={open} onClose={onClose} title={`Tip ${host}`} description="Paid on Stripe. Your name and message go to the host and may show on stream." maxWidth="max-w-md">
      {failed || closed ? <p className="text-[15px] text-[#4A4E55]">Tips are not open right now.</p> : !page ? (
        <div aria-busy className="h-40 animate-pulse rounded-[16px] bg-[#F6F7F8]" />
      ) : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }} data-tip-form>
          <fieldset>
            <legend className="mb-2 text-[14px] font-medium">Amount</legend>
            <div role="radiogroup" aria-label="Amount" className="flex flex-wrap gap-2">
              {presets.map((p) => (
                <button key={p} type="button" role="radio" aria-checked={chosen === p && pick !== 'other'} onClick={() => setPick(p)}
                  className={`${SEGMENT} border-[1.5px] border-black`}>{money(p, currency)}</button>
              ))}
              <button type="button" role="radio" aria-checked={pick === 'other'} onClick={() => setPick('other')} className={`${SEGMENT} border-[1.5px] border-black`}>Other</button>
            </div>
            {pick === 'other' && (
              <label className="mt-3 block text-[14px]">Your amount ({currency.toUpperCase()})
                <input inputMode="decimal" autoFocus value={custom} onChange={(e) => setCustom(e.target.value)} className={`${INPUT} mt-1`} placeholder="7.50" />
              </label>
            )}
          </fieldset>
          <label htmlFor={`${ids}-n`} className="block text-[14px] font-medium">Your name <span className="font-normal text-[#4A4E55]">(optional)</span></label>
          <input id={`${ids}-n`} value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} className={INPUT} placeholder="Shown as Someone if empty" />
          <label htmlFor={`${ids}-m`} className="block text-[14px] font-medium">Message <span className="font-normal text-[#4A4E55]">(optional, {MESSAGE_MAX - message.length} left)</span></label>
          <textarea id={`${ids}-m`} value={message} maxLength={MESSAGE_MAX} rows={3} onChange={(e) => setMessage(e.target.value)} className={INPUT} />
          {note && <p role="status" className={`text-[14px] ${note.tone === 'bad' ? 'text-[#C42A14]' : 'text-[#2B2E33]'}`}>{note.text}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className={BTN_SECONDARY}>Close</button>
            <button type="submit" disabled={busy || !chosen} className={BTN_PRIMARY}>
              {busy && <Loader2 size={15} className="animate-spin" />} {chosen ? `Tip ${money(chosen, currency)}` : 'Tip'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
