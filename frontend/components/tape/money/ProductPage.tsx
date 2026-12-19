'use client';

import { useId, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Download, Loader2, Play } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT } from '../ui';
import { EventShell, Notice } from '../webinar/EventShell';
import { askPurchaseLinks, fileSize, loadPublicProduct, rememberPurchaseKey, startPurchase, type PublicProduct } from '@/lib/money/products';

/**
 * A product's page (/p/<id>), Gumroad's and Lemon Squeezy's one-screen
 * product page: title, the creator, what it is (file type and size, or
 * "watch online"), the description in the creator's words, the price, and
 * one Buy button. Buying asks only for an email, because the buyer's own
 * link goes there (no account, the way member links work); payment is on
 * Stripe. "Lost your link?" sends every purchase from this creator to that
 * address again, and answers the same either way.
 */

function What({ p }: { p: PublicProduct }) {
  if (p.kind === 'video') return <p className="flex items-center gap-2 text-[15px] text-[#2B2E33]"><Play size={16} aria-hidden /> Watch online, any time, from your own link.</p>;
  return (
    <p className="flex items-center gap-2 text-[15px] text-[#2B2E33]">
      <Download size={16} aria-hidden /> {p.file?.label ?? 'File'}{p.file ? `, ${fileSize(p.file.size)}` : ''}. Download up to {p.downloadCap} time{p.downloadCap === 1 ? '' : 's'} from your own link.
    </p>
  );
}

function BuyForm({ p }: { p: PublicProduct }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const id = useId();
  const go = async () => {
    setBusy(true); setNote('');
    const r = await startPurchase(p.publicId, email.trim()).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) { rememberPurchaseKey(p.publicId, r.value.key); window.location.assign(r.value.url); return; }
    setNote(r.message); setBusy(false);
  };
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void go(); }} data-buy-form>
      <label htmlFor={id} className="block text-[14px] font-medium">Email</label>
      <input id={id} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} autoComplete="email" />
      <p className="text-[13px] text-[#4A4E55]">Your link goes to this address. One payment of {p.priceText}, nothing recurring. You pay on Stripe.</p>
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
      <button type="submit" disabled={busy} className={BTN_PRIMARY} data-buy-button>{busy && <Loader2 size={15} className="animate-spin" />} Buy for {p.priceText}</button>
    </form>
  );
}

function LostLink({ publicId }: { publicId: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const id = useId();
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="text-[14px] underline underline-offset-2">Bought this before? Email me my link</button>;
  const send = async () => {
    const r = await askPurchaseLinks(publicId, email.trim()).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    setNote(r.ok ? r.value : r.message);
  };
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }} data-links-form>
      <div className="min-w-[220px] flex-1"><label htmlFor={id} className="block text-[14px] font-medium">Email you bought with</label><input id={id} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} /></div>
      <button type="submit" className={BTN_SECONDARY}>Send my link</button>
      {note && <p role="status" className="w-full text-[14px] text-[#4A4E55]">{note}</p>}
    </form>
  );
}

export function ProductPage({ publicId }: { publicId: string }) {
  const { data: p, error, loading, retry } = useApiData<PublicProduct>(`product:${publicId}`, () => loadPublicProduct(publicId));
  const q = useSearchParams();
  if (loading) return <EventShell><div aria-busy className="h-64 animate-pulse rounded-[20px] bg-[#F6F7F8]" /></EventShell>;
  if (!p) return <EventShell>{error && <LoadFailed error={error} what="this product" onRetry={retry} missing="This product is not for sale." />}</EventShell>;
  return (
    <EventShell title={p.title}>
      {q.get('buy') === 'cancelled' && <p role="status" className="mb-6 text-[15px] text-[#4A4E55]">Nothing was charged.</p>}
      <section className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000]">
        <p className="text-[15px] text-[#4A4E55]">From {p.creator}</p>
        <p className="font-tape-display text-[32px] font-medium" data-product-price>{p.priceText}</p>
        <What p={p} />
        {p.description && <p className="whitespace-pre-line text-[15px] text-[#2B2E33]">{p.description}</p>}
        {p.open ? <BuyForm p={p} /> : <Notice title="Not on sale right now" body={`${p.creator} is not selling this at the moment.`} />}
      </section>
      <div className="mt-6"><LostLink publicId={p.publicId} /></div>
    </EventShell>
  );
}
