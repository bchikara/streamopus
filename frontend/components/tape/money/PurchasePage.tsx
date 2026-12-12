'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Loader2, Play } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_PRIMARY, CHIP } from '../ui';
import { EventShell, Notice } from '../webinar/EventShell';
import { downloadLink, fileSize, loadPurchase, purchaseKeyFor, watchLink, type PurchaseView } from '@/lib/money/products';

/**
 * The buyer's own page (/buy/<key>), Gumroad's library page for one
 * purchase: what they bought, then the one thing to do with it. A file has
 * Download and says how many downloads are left before it is clicked (the
 * cap is never a surprise); each click asks Cue for a fresh link that works
 * a few minutes. A video plays here from a short signed link the player
 * renews by itself when it runs out (Vimeo OTT's watch page). A refunded or
 * disputed purchase says plainly that access ended.
 */

function statusLine(v: PurchaseView): string {
  if (v.status === 'pending') return 'Confirming your payment with Stripe. This page updates by itself.';
  if (v.status === 'refunded') return 'This purchase was refunded, so it no longer opens.';
  if (v.status === 'disputed') return 'This payment is disputed with your bank, so access is paused.';
  if (!v.access) return 'This purchase no longer opens.';
  return `${v.price}, paid. Yours to keep.`;
}

function FileDownload({ k, v, onLeft }: { k: string; v: PurchaseView; onLeft: (n: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const go = async () => {
    setBusy(true); setNote('');
    const r = await downloadLink(k).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) { onLeft(r.value.left); window.location.assign(r.value.url); } else setNote(r.message);
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      <button type="button" disabled={busy || v.downloadsLeft === 0} onClick={() => void go()} className={BTN_PRIMARY} data-download>
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={16} aria-hidden />} Download{v.file ? ` (${v.file.label}, ${fileSize(v.file.size)})` : ''}
      </button>
      <p className="text-[14px] text-[#4A4E55]" data-downloads-left>{v.downloadsLeft} of {v.downloadCap} download{v.downloadCap === 1 ? '' : 's'} left.</p>
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}

function Player({ k }: { k: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const at = useRef(0);
  const ref = useRef<HTMLVideoElement>(null);
  const load = useCallback(async () => {
    const r = await watchLink(k).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) { setUrl(r.value.url); setNote(''); } else setNote(r.message);
  }, [k]);
  // A link that ran out: ask for a fresh one and carry on where it stopped.
  const renewals = useRef(0);
  const renew = () => {
    if (renewals.current >= 3) { setNote('The video stopped loading. Reload the page to try again.'); return; }
    renewals.current += 1;
    at.current = ref.current?.currentTime ?? 0;
    void load();
  };
  const resume = () => { if (ref.current && at.current > 0) { ref.current.currentTime = at.current; at.current = 0; void ref.current.play().catch(() => undefined); } };
  if (!url) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => void load()} className={BTN_PRIMARY} data-watch><Play size={16} aria-hidden /> Watch now</button>
        {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <video ref={ref} src={url} controls autoPlay playsInline onError={renew} onLoadedMetadata={resume} className="aspect-video w-full rounded-[16px] bg-black" data-player />
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}

export function PurchasePage({ purchaseKey }: { purchaseKey: string }) {
  const { data, error, loading, retry } = useApiData<PurchaseView>(`purchase:${purchaseKey.slice(0, 8)}`, () => loadPurchase(purchaseKey));
  const [v, setV] = useState<PurchaseView | null>(null);
  useEffect(() => { if (data) setV(data); }, [data]);
  useEffect(() => {
    if (v?.status !== 'pending') return;
    const t = setTimeout(() => { void loadPurchase(purchaseKey).then(setV).catch(() => undefined); }, 2000);
    return () => clearTimeout(t);
  }, [v, purchaseKey]);
  if (loading && !v) return <EventShell><div aria-busy className="h-48 animate-pulse rounded-[20px] bg-[#F6F7F8]" /></EventShell>;
  if (!v) return <EventShell>{error && <LoadFailed error={error} what="your purchase" onRetry={retry} missing="This link does not work. Use the latest email about your purchase, or ask for it again on the product page." />}</EventShell>;
  return (
    <EventShell title={v.title}>
      <section aria-live="polite" className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000]">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[15px] text-[#4A4E55]">From {v.creator}</p>
          <span className={CHIP} data-purchase-status>{v.status === 'pending' ? 'Confirming' : v.access ? 'Paid' : v.status === 'refunded' ? 'Refunded' : 'Closed'}</span>
        </div>
        <p className="text-[16px]" data-purchase-line>{statusLine(v)}</p>
        {v.access && v.kind === 'file' && <FileDownload k={purchaseKey} v={v} onLeft={(n) => setV({ ...v, downloadsLeft: n })} />}
        {v.access && v.kind === 'video' && <Player k={purchaseKey} />}
      </section>
      <p className="mt-8 text-[14px]"><a href={v.productPage} className="underline">Product page</a></p>
    </EventShell>
  );
}

/** Back from Stripe: this tab kept the key, so open the purchase; else the email has it. */
export function PurchaseThanks({ product }: { product: string }) {
  const router = useRouter();
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const key = product ? purchaseKeyFor(product) : null;
    if (key) router.replace(`/buy/${key}`); else setMissing(true);
  }, [product, router]);
  return <EventShell title="Thank you">{missing ? <Notice title="Thank you for your purchase" body="Your link is in your email. It works without a password." /> : <div aria-busy className="h-24 animate-pulse rounded-[20px] bg-[#F6F7F8]" />}</EventShell>;
}
