'use client';

import { useCallback, useState } from 'react';
import { ArrowLeft, CalendarCheck, Clock, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_PRIMARY, FOCUS } from '../ui';
import { EventShell, Notice } from '../webinar/EventShell';
import { SlotPicker } from './SlotPicker';
import { GuestForm, emptyDraft, type GuestDraft } from './GuestForm';
import { book, loadPublicPage, loadSlots, uploadBookingPhoto, type PublicPage } from '@/lib/booking/api';
import { ownZone, whenLabel } from '@/lib/booking/slots';

/**
 * A show's guest booking page, /book/<slug>. Calendly's two steps (pick a
 * time, then your details) with Podmatch's guest profile and the host's
 * release on the same form, and Riverside's "you're booked" end: the time in
 * your zone, the calendar invite on its way, and your own link (sent by
 * email only, so nobody can book and sign in someone else's name) to move,
 * cancel or sign later. A time taken a moment earlier by someone else comes
 * back as one calm line with a fresh list; nothing else is lost.
 */

type Step = { kind: 'pick' } | { kind: 'form'; start: number } | { kind: 'done'; start: number; email: string; signed: boolean; photoNote: string };

function Header({ page }: { page: PublicPage }) {
  return (
    <div className="mb-6 space-y-2">
      <p className="text-[15px] font-medium">{page.show}</p>
      <p className="flex items-center gap-1.5 text-[14px] text-[#4A4E55]"><Clock size={15} aria-hidden /> {page.durationMin} minutes, online. One link, no install.</p>
      {page.intro && <p className="whitespace-pre-line text-[15px] text-[#2B2E33]">{page.intro}</p>}
    </div>
  );
}

function Done({ step, tz, page }: { step: Extract<Step, { kind: 'done' }>; tz: string; page: PublicPage }) {
  return (
    <div className="space-y-4" data-testid="booking-done">
      <Notice title="You're booked" body={`${whenLabel(step.start, tz)} with ${page.host}. The confirmation and calendar invite are on their way to your inbox.`} />
      {step.photoNote && <p role="status" className="text-[14px] text-[#4A4E55]">{step.photoNote}</p>}
      <p className="flex items-start gap-2 text-[15px]" data-testid="booking-email-note"><CalendarCheck size={16} className="mt-0.5 shrink-0" aria-hidden /> Your booking link is in the email we sent to {step.email}. Use it to move or cancel{page.release ? ', and to confirm your signature' : ''}.</p>
      {page.release && !step.signed && <p className="text-[15px]">Please sign the guest release before the show, from the link in that email or in the green room on the day.</p>}
    </div>
  );
}

function useBook(slug: string, page: PublicPage | null, tz: string, onTaken: () => void) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const submit = async (start: number, d: GuestDraft): Promise<Step | null> => {
    if (!page) return null;
    const signNow = Boolean(page.release && d.release.agree && d.release.signedName.trim().length >= 2);
    setBusy(true); setNote('');
    const r = await book(slug, {
      start, timezone: tz, guest: { name: d.name.trim(), email: d.email.trim(), bio: d.bio, topics: d.topics }, answers: d.answers, website: d.website,
      ...(signNow ? { signature: { agree: true, signedName: d.release.signedName.trim() } } : {}),
    });
    if (!r.ok) {
      setBusy(false); setNote(r.message);
      if (r.code === 'slot-taken') onTaken();
      return null;
    }
    const photo = d.photo ? await uploadBookingPhoto(r.value.photoKey, d.photo) : null;
    setBusy(false);
    return { kind: 'done', start, email: d.email.trim(), signed: r.value.signed, photoNote: photo && !photo.ok ? `Booked, but the photo did not upload: ${photo.message} You can add it from the link in your email.` : '' };
  };
  return { busy, note, setNote, submit };
}

export function BookingPublicPage({ slug }: { slug: string }) {
  const { data: page, error, loading, retry } = useApiData<PublicPage>(`booking:${slug}`, () => loadPublicPage(slug));
  const slots = useApiData<number[]>(page?.open ? `booking-slots:${slug}` : null, () => loadSlots(slug));
  const [tz, setTz] = useState(ownZone);
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [draft, setDraft] = useState<GuestDraft>(emptyDraft);
  const backToPick = useCallback(() => { setStep({ kind: 'pick' }); slots.retry(); }, [slots]);
  const { busy, note, setNote, submit } = useBook(slug, page ?? null, tz, backToPick);

  if (loading) return <EventShell><div aria-busy className="h-64 animate-pulse rounded-[20px] bg-[#F6F7F8]" /></EventShell>;
  if (!page) return <EventShell>{error && <LoadFailed error={error} what="this booking page" onRetry={retry} missing="This booking page does not exist." />}</EventShell>;
  return (
    <EventShell host={page.host} title={page.title}>
      <Header page={page} />
      {!page.open && <Notice title="Not taking bookings" body={`${page.host} is not taking guest bookings right now.`} />}
      {page.open && step.kind === 'pick' && (
        <section aria-label="Pick a time" className="space-y-3">
          {note && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px]">{note}</p>}
          {slots.loading ? <div aria-busy className="h-48 animate-pulse rounded-[20px] bg-[#F6F7F8]" /> : slots.error ? <LoadFailed error={slots.error} what="the open times" onRetry={slots.retry} /> : (
            <SlotPicker starts={slots.data ?? []} tz={tz} onTz={setTz} picked={null} hostZone={page.timezone} onPick={(start) => { setNote(''); setStep({ kind: 'form', start }); }} />
          )}
        </section>
      )}
      {page.open && step.kind === 'form' && (
        <form className="space-y-5" data-testid="booking-form" onSubmit={(e) => { e.preventDefault(); void submit(step.start, draft).then((s) => { if (s) setStep(s); }); }}>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] border-2 border-black bg-white px-4 py-3">
            <p className="text-[15px] font-semibold">{whenLabel(step.start, tz)}</p>
            <button type="button" onClick={() => setStep({ kind: 'pick' })} className={`inline-flex items-center gap-1 text-[14px] underline underline-offset-2 ${FOCUS}`}><ArrowLeft size={14} aria-hidden /> Change time</button>
          </div>
          <GuestForm page={page} draft={draft} onChange={setDraft} onProblem={setNote} />
          {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
          <div className="flex justify-end">
            <button type="submit" disabled={busy} className={BTN_PRIMARY} data-testid="booking-submit">{busy && <Loader2 size={15} className="animate-spin" aria-hidden />} Book this time</button>
          </div>
        </form>
      )}
      {step.kind === 'done' && <Done step={step} tz={tz} page={page} />}
    </EventShell>
  );
}
