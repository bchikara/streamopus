'use client';

import { useState } from 'react';
import Link from 'next/link';
import { FileText, Video } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../../states/LoadFailed';
import { LinesSkeleton } from '../../states/Skeleton';
import { BTN_DANGER_SM, BTN_SECONDARY, CHIP, LIST_CARD } from '../../ui';
import { guestHeadshotUrl, hostCancel, loadGuests, releasePdfUrl, type GuestRow, type ReleaseStatus } from '@/lib/booking/api';
import { whenLabel, ownZone } from '@/lib/booking/slots';

/**
 * Every guest who booked a show (Podmatch's and Riverside's guest lists):
 * upcoming first, then past and cancelled, each with the release status
 * where the host looks for it (a chip on the row, Linear-style), the session
 * and the takes recorded in it, and the signed release as a PDF.
 */

const RELEASE: Record<ReleaseStatus, { text: string; warn: boolean }> = {
  none: { text: 'No release', warn: false },
  unsigned: { text: 'Release not signed', warn: true },
  signed: { text: 'Release signed', warn: false },
  'signed-older': { text: 'Signed an earlier version', warn: true },
  'signed-unverified': { text: 'Signed, email not verified', warn: true },
};

function ReleaseChip({ g }: { g: GuestRow }) {
  const r = RELEASE[g.release.status];
  return <span data-testid="release-status" data-status={g.release.status} className={r.warn ? 'rounded-full bg-[#FFF4D6] px-2.5 py-0.5 text-[12px] font-medium text-black ring-1 ring-[#E8C44A]' : CHIP}>{r.text}</span>;
}

function Row({ g, tz, onChanged }: { g: GuestRow; tz: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <li className="px-5 py-4" data-guest={g.email}>
      <div className="flex flex-wrap items-center gap-3">
        {g.hasHeadshot
          // eslint-disable-next-line @next/next/no-img-element -- the guest's photo from the API, host only
          ? <img src={guestHeadshotUrl(g.id)} alt="" className="h-10 w-10 rounded-full border-[1.5px] border-black object-cover" />
          : <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-[#F6F7F8] text-[15px] font-semibold">{g.name.slice(0, 1)}</span>}
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="min-w-0 text-left">
          <p className="text-[15px] font-medium">{g.name} <span className="font-normal text-[#4A4E55]">· {g.show}</span></p>
          <p className="text-[14px] text-[#4A4E55]">{whenLabel(g.start, tz)}{g.status === 'cancelled' ? ' · cancelled' : ''}</p>
        </button>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <ReleaseChip g={g} />
          {g.release.signed && <a href={releasePdfUrl(g.id)} target="_blank" rel="noreferrer" className={BTN_SECONDARY}><FileText size={14} aria-hidden /> Release PDF</a>}
          {g.sessionId && g.status !== 'cancelled' && <Link href={`/studio/${g.sessionSlug ?? g.sessionId}`} className={BTN_SECONDARY}><Video size={14} aria-hidden /> Session</Link>}
        </span>
      </div>
      {open && (
        <div className="mt-3 space-y-2 pl-[52px] text-[14px]">
          <p><a href={`mailto:${g.email}`} className="underline underline-offset-2">{g.email}</a></p>
          {g.bio && <p className="whitespace-pre-line"><span className="font-medium">Bio:</span> {g.bio}</p>}
          {g.topics && <p className="whitespace-pre-line"><span className="font-medium">Topics:</span> {g.topics}</p>}
          {g.answers.map((a) => <p key={a.id}><span className="font-medium">{a.label}:</span> {a.value}</p>)}
          {g.release.signed && <p className="text-[#4A4E55]">Signed by {g.release.signed.signedName}, {new Date(g.release.signed.signedAt).toLocaleString()} (version {g.release.signed.version}{g.release.signed.country ? `, ${g.release.signed.country}` : ''}).{g.release.signed.verified ? '' : ' Signed on the public booking form; it counts once the guest confirms it on the link we emailed them.'}</p>}
          {g.takes.length > 0 && <p>Recordings: {g.takes.map((t, i) => <span key={t.id}>{i ? ', ' : ''}<Link href={`/dashboard/library/rec-${t.id}`} className="underline underline-offset-2">{t.name}</Link></span>)}</p>}
          {g.status === 'booked' && (asking ? (
            <span className="flex flex-wrap items-center gap-2">Cancel and tell {g.name}?
              <button type="button" className={BTN_DANGER_SM} onClick={() => void hostCancel(g.id).then(onChanged)}>Cancel booking</button>
              <button type="button" autoFocus className={BTN_SECONDARY} onClick={() => setAsking(false)}>Keep</button>
            </span>
          ) : <button type="button" className={BTN_SECONDARY} onClick={() => setAsking(true)}>Cancel booking</button>)}
        </div>
      )}
    </li>
  );
}

export function GuestsPart() {
  const { data, error, loading, retry } = useApiData('booking-guests', loadGuests);
  const tz = ownZone();
  if (loading) return <LinesSkeleton label="Loading your guests" lines={4} />;
  if (!data) return error ? <LoadFailed error={error} what="your guests" onRetry={retry} /> : null;
  const list = (title: string, rows: GuestRow[], empty: string) => (
    <section className="space-y-2" aria-label={title}>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {rows.length ? <ul className={LIST_CARD} data-testid={`guests-${title.toLowerCase()}`}>{rows.map((g) => <Row key={g.id} g={g} tz={tz} onChanged={retry} />)}</ul>
        : <p className="rounded-[16px] bg-[#F6F7F8] px-4 py-3 text-[14px] text-[#4A4E55]">{empty}</p>}
    </section>
  );
  return (
    <div className="space-y-6">
      {list('Upcoming', data.upcoming, 'No guests booked yet. Share your booking page link.')}
      {list('Past', data.past, 'Past and cancelled guests show here.')}
    </div>
  );
}
