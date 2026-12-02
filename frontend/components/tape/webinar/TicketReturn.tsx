'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { BTN_PRIMARY } from '../ui';
import { CalendarButtons, Notice } from './EventShell';
import { checkoutKeyFor, loadCheckoutState } from './ticketApi';
import type { PaymentStatus, PublicPage } from './api';

/**
 * The buyer is back from Stripe Checkout (Luma and Gumroad: you land on the
 * same event page, which turns into "You're in" with the ticket right there;
 * no account, no second page). The payment is confirmed by Stripe, not by the
 * redirect, so the card says "Confirming your payment" in place and checks a
 * few times; it never blocks the page and never shows a counter. If Stripe is
 * slow, the email is the fallback. Only the tab that started the payment can
 * see the watch link here (it kept a key); any other browser is pointed to
 * the email.
 */

const POLL_MS = 2000;
const POLLS = 30;

type View = { kind: 'checking' } | { kind: 'elsewhere' } | { kind: 'paid'; watchUrl?: string } | { kind: 'slow' } | { kind: 'ended'; status: PaymentStatus | 'unknown' };

export function TicketReturn({ publicId, checkoutId, page }: { publicId: string; checkoutId: string; page: PublicPage }) {
  const [view, setView] = useState<View>({ kind: 'checking' });
  useEffect(() => {
    let stop = false;
    let n = 0;
    const key = checkoutKeyFor(publicId);
    if (!key) { setView({ kind: 'elsewhere' }); return; }
    const tick = async () => {
      if (stop) return;
      const s = await loadCheckoutState(publicId, checkoutId, key).catch(() => null);
      if (stop) return;
      if (s?.status === 'paid') { setView({ kind: 'paid', watchUrl: s.watchUrl }); return; }
      if (s && s.status !== 'pending') { setView({ kind: 'ended', status: s.status }); return; }
      n += 1;
      if (n >= POLLS) { setView({ kind: 'slow' }); return; }
      window.setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => { stop = true; };
  }, [publicId, checkoutId]);

  if (view.kind === 'paid') {
    return (
      <section aria-live="polite" className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6">
        <p className="flex items-center gap-2 text-[15px] font-medium"><span className="grid h-6 w-6 place-items-center rounded-full bg-[#C7F000]"><Check size={14} strokeWidth={3} /></span> {page.ticket?.mode === 'replay' ? 'The replay is yours' : 'You are in'}</p>
        <p className="text-[16px] text-[#4A4E55]">Paid. We emailed you the receipt from Stripe and your own watch link.</p>
        {view.watchUrl && <Link href={new URL(view.watchUrl).pathname} className={BTN_PRIMARY}>Open your watch page</Link>}
        {page.ticket?.mode !== 'replay' && <CalendarButtons calendar={page.calendar} />}
      </section>
    );
  }
  if (view.kind === 'elsewhere') return <Notice title="Check your email" body="Once Stripe confirms the payment, your receipt and your own watch link arrive by email." />;
  if (view.kind === 'slow') return <Notice title="Your payment is still being confirmed" body="This can take a few minutes. Your watch link arrives by email as soon as Stripe confirms it." />;
  if (view.kind === 'ended') {
    const failed = view.status === 'expired' || view.status === 'failed';
    return <Notice title={failed ? 'The payment did not go through' : 'We could not find this payment'} body={failed ? 'Nothing was charged. Register again to try once more.' : 'If you paid, your watch link is in your email.'} />;
  }
  return (
    <section aria-live="polite" aria-busy className="flex items-center gap-3 rounded-[20px] bg-[#F6F7F8] p-6 text-[16px]">
      <Loader2 size={18} className="animate-spin" /> Confirming your payment
    </section>
  );
}
