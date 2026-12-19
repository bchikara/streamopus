'use client';

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_SECONDARY } from '../ui';
import { BRAND_BUTTON, CalendarButtons, EventShell, Notice } from './EventShell';
import { Agenda, Speakers } from './PageDetails';
import { RegisterForm } from './RegisterForm';
import { MembersGate } from '../money/MembersGate';
import { TicketReturn } from './TicketReturn';
import { EMPTY_PAGE, loadPublicPage, type PublicPage, type RegisterAnswer } from './api';

/**
 * The public registration page for a booked show (Luma's event page: who,
 * what, when in your own time zone, spots left, one card to sign up; once
 * registered, the card turns into the thank-you in place, with
 * add-to-calendar right there, as Livestorm does). Branded from the
 * webinar's brand kit (EventShell), with the host's cover, speakers and
 * agenda; the thank-you carries the host's own message and, when set, takes
 * the visitor on to the host's page after a few seconds (Livestorm's
 * thank-you redirect), with the link to go now. Full, closed, ended and
 * cancelled replace the form with one calm line.
 *
 * Paid pages (Luma paid events, Crowdcast tickets, Gumroad checkout): the
 * price sits on the button and the refund rule right under it, the buyer
 * fills the same short form and pays on Stripe's own page, then lands back
 * here (TicketReturn). The watch link is never shown before Stripe confirms.
 */

const STATE_LINE: Record<Exclude<PublicPage['state'], 'open'>, { title: string; body: string }> = {
  closed: { title: 'Registration is closed', body: 'The host is not taking more sign-ups for this event.' },
  full: { title: 'This event is full', body: 'Every spot is taken.' },
  ended: { title: 'This event has happened', body: 'Registration is over. If you registered, your watch link is in your email.' },
  cancelled: { title: 'This event was cancelled', body: 'There is nothing to register for.' },
};

export type Done = Extract<RegisterAnswer, { ok: true; kind: 'new' | 'again' }>;
const REDIRECT_SECONDS = 6;

function Redirecting({ to }: { to: string }) {
  const [left, setLeft] = useState(REDIRECT_SECONDS);
  useEffect(() => {
    if (left <= 0) { window.location.assign(to); return; }
    const t = window.setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => window.clearTimeout(t);
  }, [left, to]);
  const host = (() => { try { return new URL(to).hostname; } catch { return 'the next page'; } })();
  return (
    <p className="flex flex-wrap items-center gap-3 text-[15px] text-[#4A4E55]">
      <span aria-live="off">Taking you to {host} in {Math.max(0, left)} s.</span>
      <a href={to} rel="noopener" className={BTN_SECONDARY}>Go now</a>
    </p>
  );
}

/** The thank-you, in place of the form. `preview` draws it for the editor without a real registration or redirect. */
export function Registered({ answer, page, preview = false }: { answer: Done; page: PublicPage; preview?: boolean }) {
  const thanks = (page.page ?? EMPTY_PAGE).thankYou;
  return (
    <section aria-live="polite" className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6">
      <p className="flex items-center gap-2 text-[15px] font-medium"><span className="grid h-6 w-6 place-items-center rounded-full border-2 border-black bg-[var(--ev-accent,#C7F000)] text-[var(--ev-on-accent,#000)]"><Check size={13} strokeWidth={3} /></span> {answer.kind === 'new' ? 'You are registered' : 'Check your email'}</p>
      {thanks.message && answer.kind === 'new' && <p className="whitespace-pre-line text-[16px] text-[#2B2E33]">{thanks.message}</p>}
      <p className="text-[16px] text-[#4A4E55]">
        {answer.kind === 'new'
          ? 'We emailed you a confirmation with your own watch link, and we will remind you before it starts.'
          : page.ticket ? 'If this address is registered, we emailed it the next step: your watch link, or a link to finish paying.' : 'If this address is registered, we sent the confirmation with the watch link to it again.'}
      </p>
      {answer.watchUrl && <Link href={new URL(answer.watchUrl).pathname} className={BRAND_BUTTON}>Open your watch page</Link>}
      <CalendarButtons calendar={page.calendar} />
      {/^https:\/\//.test(thanks.redirectUrl) && answer.kind === 'new' && (preview ? <p className="text-[15px] text-[#4A4E55]">Then visitors go on to {thanks.redirectUrl} after {REDIRECT_SECONDS} seconds.</p> : <Redirecting to={thanks.redirectUrl} />)}
    </section>
  );
}

/** Everything under the hero: description, speakers, agenda, then the form or its replacement. Shared by the page and the editor's preview. */
export function RegisterBody({ page, publicId, preview = false, paidId = null, unpaid = false }: { page: PublicPage; publicId: string; preview?: boolean; paidId?: string | null; unpaid?: boolean }) {
  const [answer, setAnswer] = useState<Done | null>(null);
  const design = page.page ?? EMPTY_PAGE;
  return (
    <>
      {page.description && <p className="mb-8 whitespace-pre-line text-[16px] leading-relaxed text-[#2B2E33]">{page.description}</p>}
      <Speakers speakers={design.speakers} />
      <Agenda agenda={design.agenda} />
      {page.members && !paidId ? <MembersGate gate={page.members} publicId={publicId} host={page.host} />
        : paidId ? <TicketReturn publicId={publicId} checkoutId={paidId} page={page} />
        : answer ? <Registered answer={answer} page={page} />
        : page.ticket && !page.ticket.onSale && page.state === 'open' ? <Notice title="Tickets are not on sale right now" body="Check back soon, or contact the host." />
        : page.state === 'open'
          ? (
            <>
              {unpaid && <p role="status" className="mb-3 rounded-[12px] bg-[#F6F7F8] px-4 py-3 text-[15px] text-[#4A4E55]">Payment not finished. Nothing was charged; your spot is held for a few more minutes.</p>}
              {page.ticket?.mode === 'replay' && <p className="mb-3 text-[15px] font-medium">The live show is over. Buy the replay to watch it.</p>}
              {page.spotsLeft !== null && <p className="mb-3 text-[14px] font-medium text-[#4A4E55]">{page.spotsLeft === 1 ? '1 spot left' : `${page.spotsLeft} spots left`}</p>}
              <RegisterForm publicId={publicId} page={page} onDone={setAnswer} preview={preview} />
            </>
          )
          : <Notice {...STATE_LINE[page.state]} />}
    </>
  );
}

export function RegisterPage({ publicId }: { publicId: string }) {
  const { data: page, error, loading, retry } = useApiData<PublicPage>(`webinar-page:${publicId}`, () => loadPublicPage(publicId));
  const params = useSearchParams();
  if (loading) return <EventShell><div aria-busy className="h-64 animate-pulse rounded-[20px] bg-[#F6F7F8]" /></EventShell>;
  if (!page) return <EventShell>{error && <LoadFailed error={error} what="this event" onRetry={retry} missing={error.status === 410 ? 'This event is no longer available.' : 'This registration page does not exist. Check the link you were sent.'} />}</EventShell>;
  return (
    <EventShell brand={page.brand} theme={page.page?.theme} host={page.host} title={page.title} start={page.start} end={page.end} cover={page.page?.cover} report={{ kind: 'register', id: page.publicId ?? publicId }} badge={page.badge} whiteLabel={page.whiteLabel}>
      <RegisterBody page={page} publicId={page.publicId ?? publicId} paidId={params.get('paid')} unpaid={params.get('unpaid') === '1'} />
    </EventShell>
  );
}
