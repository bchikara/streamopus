'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_PRIMARY } from '../ui';
import { CalendarButtons, EventShell, Notice } from './EventShell';
import { RegisterForm } from './RegisterForm';
import { loadPublicPage, type PublicPage, type RegisterAnswer } from './api';

/**
 * The public registration page for a booked show (Luma's event page: who,
 * what, when in your own time zone, spots left, one card to sign up; once
 * registered, the card turns into the confirmation in place, with
 * add-to-calendar right there, as Livestorm does). Full, closed, ended and
 * cancelled replace the form with one calm line.
 */

const STATE_LINE: Record<Exclude<PublicPage['state'], 'open'>, { title: string; body: string }> = {
  closed: { title: 'Registration is closed', body: 'The host is not taking more sign-ups for this event.' },
  full: { title: 'This event is full', body: 'Every spot is taken.' },
  ended: { title: 'This event has happened', body: 'Registration is over. If you registered, your watch link is in your email.' },
  cancelled: { title: 'This event was cancelled', body: 'There is nothing to register for.' },
};

function Registered({ answer, page }: { answer: Extract<RegisterAnswer, { ok: true }>; page: PublicPage }) {
  return (
    <section aria-live="polite" className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6">
      <p className="flex items-center gap-2 text-[15px] font-medium"><span className="grid h-6 w-6 place-items-center rounded-full bg-[#C7F000]"><Check size={14} strokeWidth={3} /></span> {answer.kind === 'new' ? 'You are registered' : 'Check your email'}</p>
      <p className="text-[16px] text-[#4A4E55]">
        {answer.kind === 'new'
          ? 'We emailed you a confirmation with your own watch link, and we will remind you before it starts.'
          : 'If this address is registered, we sent the confirmation with the watch link to it again.'}
      </p>
      {answer.watchUrl && <Link href={new URL(answer.watchUrl).pathname} className={BTN_PRIMARY}>Open your watch page</Link>}
      <CalendarButtons calendar={page.calendar} />
    </section>
  );
}

export function RegisterPage({ publicId }: { publicId: string }) {
  const { data: page, error, loading, retry } = useApiData<PublicPage>(`webinar-page:${publicId}`, () => loadPublicPage(publicId));
  const [answer, setAnswer] = useState<Extract<RegisterAnswer, { ok: true }> | null>(null);

  if (loading) return <EventShell><div aria-busy className="h-64 animate-pulse rounded-[20px] bg-[#F6F7F8]" /></EventShell>;
  if (!page) return <EventShell>{error && <LoadFailed error={error} what="this event" onRetry={retry} missing="This registration page does not exist. Check the link you were sent." />}</EventShell>;
  return (
    <EventShell brand={page.brand} host={page.host} title={page.title} start={page.start} end={page.end}>
      {page.description && <p className="mb-6 whitespace-pre-line text-[16px] leading-relaxed text-[#2B2E33]">{page.description}</p>}
      {answer ? <Registered answer={answer} page={page} />
        : page.state === 'open'
          ? (
            <>
              {page.spotsLeft !== null && <p className="mb-3 text-[14px] font-medium text-[#4A4E55]">{page.spotsLeft === 1 ? '1 spot left' : `${page.spotsLeft} spots left`}</p>}
              <RegisterForm publicId={publicId} page={page} onDone={setAnswer} />
            </>
          )
          : <Notice {...STATE_LINE[page.state]} />}
    </EventShell>
  );
}
