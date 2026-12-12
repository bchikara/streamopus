'use client';

import { useState } from 'react';
import { ImageUp, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_DANGER_SM, BTN_PRIMARY, BTN_PRIMARY_SM, BTN_SECONDARY, LIST_CARD } from '../ui';
import { EventShell, Notice } from '../webinar/EventShell';
import { SlotPicker } from './SlotPicker';
import { ReleaseSignCard, ReleaseText } from './ReleaseSign';
import { cancelOwnBooking, confirmSignature, loadBooking, loadMoveSlots, moveBooking, signRelease, uploadHeadshot, type GuestBookingView } from '@/lib/booking/api';
import { ownZone, whenLabel } from '@/lib/booking/slots';

/**
 * The guest's own booking page, /booking/<token> (Calendly's "Reschedule or
 * cancel" page): the time in their zone, the studio link, a new time picked
 * from the same open list, cancel with one confirm (the safe answer "Keep"
 * focused), the release to sign if it is still due, and the headshot. No
 * sign-in: the link from their email is the key.
 */

function Move({ token, tz, setTz, hostZone, onMoved }: { token: string; tz: string; setTz: (z: string) => void; hostZone: string; onMoved: () => void }) {
  const slots = useApiData<number[]>(`move:${token}`, () => loadMoveSlots(token));
  const [picked, setPicked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const go = async () => {
    if (picked === null) return;
    setBusy(true); setNote('');
    const r = await moveBooking(token, picked);
    setBusy(false);
    if (r.ok) { onMoved(); return; }
    setNote(r.message); setPicked(null); slots.retry();
  };
  if (slots.loading) return <div aria-busy className="h-40 animate-pulse rounded-[20px] bg-[#F6F7F8]" />;
  if (slots.error) return <LoadFailed error={slots.error} what="the open times" onRetry={slots.retry} />;
  return (
    <div className="space-y-3">
      <SlotPicker starts={slots.data ?? []} tz={tz} onTz={setTz} picked={picked} onPick={setPicked} hostZone={hostZone} />
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
      <div className="flex justify-end">
        <button type="button" disabled={picked === null || busy} onClick={() => void go()} className={BTN_PRIMARY_SM} data-testid="move-confirm">
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden />} {picked === null ? 'Pick a new time' : `Move to ${whenLabel(picked, tz)}`}
        </button>
      </div>
    </div>
  );
}

function CancelRow({ token, onDone }: { token: string; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  if (!asking) return <button type="button" onClick={() => setAsking(true)} className={BTN_SECONDARY} data-testid="cancel-booking">Cancel booking</button>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[14px]">Cancel this booking?</span>
      <button type="button" className={BTN_DANGER_SM} data-testid="cancel-confirm" onClick={() => void cancelOwnBooking(token).then((r) => (r.ok ? onDone() : setNote(r.message)))}>Cancel it</button>
      <button type="button" autoFocus onClick={() => setAsking(false)} className={BTN_SECONDARY}>Keep</button>
      {note && <p role="status" className="w-full text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}

function Photo({ token, has, onDone }: { token: string; has: boolean; onDone: () => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="space-y-1">
      <label className={`${BTN_SECONDARY} cursor-pointer`}>
        <ImageUp size={15} aria-hidden /> {has ? 'Replace headshot' : 'Add a headshot'}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          void uploadHeadshot(token, f).then((r) => { setNote(r.ok ? 'Photo saved.' : r.message); if (r.ok) onDone(); });
        }} />
      </label>
      {note && <p role="status" className="text-[14px] text-[#4A4E55]">{note}</p>}
    </div>
  );
}

/**
 * A release signed on the public booking form: anyone could have typed it
 * under this address, so it counts only when the guest says so here (or
 * signs again themselves). Both answers are explicit; opening this page
 * verifies nothing.
 */
function ConfirmSigned({ token, b, reload }: { token: string; b: GuestBookingView; reload: () => void }) {
  const [own, setOwn] = useState(false);
  const [note, setNote] = useState('');
  const release = b.release;
  if (!release?.signed) return null;
  if (own) return <ReleaseSignCard release={release} signed={null} onSign={async (name) => { const r = await signRelease(token, name, 'link'); if (r.ok) { reload(); return null; } return r.message; }} />;
  return (
    <div className="space-y-3" data-testid="confirm-signature">
      <ReleaseText release={release} />
      <p className="text-[15px]">This release was signed on the booking form as <span className="font-semibold">{release.signed.signedName}</span>. Is that you?</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => setOwn(true)} className={BTN_SECONDARY}>No, I will sign it myself</button>
        <button type="button" className={BTN_PRIMARY_SM} data-testid="confirm-signature-yes" onClick={() => void confirmSignature(token).then((r) => (r.ok ? reload() : setNote(r.message)))}>Yes, this is my signature</button>
      </div>
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}

function Booked({ token, b, reload }: { token: string; b: GuestBookingView; reload: () => void }) {
  const [tz, setTz] = useState(ownZone);
  const [moving, setMoving] = useState(false);
  return (
    <div className="space-y-6">
      <section className={`${LIST_CARD} space-y-3 p-5`}>
        <p className="text-[14px] text-[#4A4E55]">Your booking</p>
        <p className="font-tape-display text-[22px] font-medium" data-testid="booking-when">{whenLabel(b.start, tz)}</p>
        {b.joinLink && <a href={b.joinLink} className={BTN_PRIMARY}>Open the studio link</a>}
        {b.canChange && (
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" onClick={() => setMoving((v) => !v)} className={BTN_SECONDARY} aria-expanded={moving} data-testid="reschedule">{moving ? 'Keep this time' : 'Pick a new time'}</button>
            <CancelRow token={token} onDone={reload} />
          </div>
        )}
      </section>
      {moving && <Move token={token} tz={tz} setTz={setTz} hostZone={b.hostTimezone} onMoved={() => { setMoving(false); reload(); }} />}
      {b.release && (
        <section aria-label="Guest release" className="space-y-3">
          <h2 className="text-[18px] font-semibold">{b.release.name}</h2>
          {b.release.signed && !b.release.signed.verified ? <ConfirmSigned token={token} b={b} reload={reload} /> : <ReleaseSignCard release={b.release} signed={b.release.signed} onSign={async (name) => { const r = await signRelease(token, name, 'link'); if (r.ok) { reload(); return null; } return r.message; }} />}
        </section>
      )}
      <section aria-label="Your details" className="space-y-2">
        <h2 className="text-[18px] font-semibold">Your details</h2>
        <p className="text-[15px]">{b.guest.name} · {b.guest.email}</p>
        <Photo token={token} has={b.guest.hasHeadshot} onDone={reload} />
      </section>
    </div>
  );
}

export function ManageBooking({ token }: { token: string }) {
  const { data: b, error, loading, retry } = useApiData<GuestBookingView>(`managed:${token}`, () => loadBooking(token));
  if (loading) return <EventShell><div aria-busy className="h-64 animate-pulse rounded-[20px] bg-[#F6F7F8]" /></EventShell>;
  if (!b) return <EventShell>{error && <LoadFailed error={error} what="your booking" onRetry={retry} missing="This booking link does not work. Check the latest email about your booking." />}</EventShell>;
  return (
    <EventShell host={b.host} title={b.show}>
      {b.status === 'cancelled' && <Notice title="This booking is cancelled" body="Nothing else to do. You can book again from the show's booking page." />}
      {b.status === 'over' && <Notice title="This show has happened" body={`Thank you for being a guest on ${b.show}.`} />}
      {b.status === 'booked' && <Booked token={token} b={b} reload={retry} />}
    </EventShell>
  );
}
