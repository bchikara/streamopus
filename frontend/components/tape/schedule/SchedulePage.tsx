'use client';

import { HowToConnect } from '../help/HowToConnect';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BTN_PRIMARY, BTN_PRIMARY_SM, BTN_SECONDARY, MENU_ITEM, ICON_BTN_SM } from '../ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarPlus, Check, Copy, MoreHorizontal, Pencil, Radio, Repeat, Trash2, UserPlus, Users } from 'lucide-react';
import { cancelWholeSeries, downloadSeriesIcs, listSeries, type SeriesView } from '@/lib/series/seriesApi';
import { logger } from '@/lib/logger';
import { useSession, type Session } from '@/contexts/SessionContext';
import { useToast } from '@/contexts/ToastContext';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { BookingForm } from './BookingForm';
import { InviteSheet } from '../invite/InviteSheet';
import { asLoadError } from '@/lib/net/loadError';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { clock, dayLabel, downloadIcs, googleCalendarUrl, guestLink, isBooking, lengthLabel, slotOf, untilLabel, zoneName, type Slot } from './time';

/**
 * Bookings: sessions planned ahead, by day (Riverside's upcoming list,
 * Calendly's scheduled events). Each one answers what hosts ask before a
 * recording: when, who is coming, and how the guest gets in, with the guest
 * link and a calendar invite one press away. Takes started on the spot are
 * not bookings; they live in the Library. Bookings that came and went without
 * have passed fold away under "Past bookings".
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const PILL = `flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3.5 py-2 text-[14px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;

interface Row { s: Session; slot: Slot }

function useBookings(sessions: Session[]) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 30000); return () => window.clearInterval(id); }, []);
  return useMemo(() => {
    const rows = sessions
      .filter((s) => s.status === 'scheduled' || s.status === 'live')
      .map((s) => ({ s, slot: slotOf(s) }))
      .filter((r) => !Number.isNaN(r.slot.start) && isBooking(r.s, r.slot));
    const ahead = rows.filter((r) => r.slot.end > now).sort((a, b) => a.slot.start - b.slot.start);
    const missed = rows.filter((r) => r.slot.end <= now).sort((a, b) => b.slot.start - a.slot.start);
    const days: Array<{ label: string; rows: Row[] }> = [];
    ahead.forEach((r) => {
      const label = dayLabel(r.slot.start);
      const last = days[days.length - 1];
      if (last?.label === label) last.rows.push(r); else days.push({ label, rows: [r] });
    });
    return { days, missed, now };
  }, [sessions, now]);
}

function CopyLink({ s }: { s: Session }) {
  const { showToast } = useToast();
  const [done, setDone] = useState(false);
  if (!s.shareToken) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(guestLink(s.shareToken)); setDone(true); window.setTimeout(() => setDone(false), 2000); }
    catch { showToast('error', 'Could not copy. Open the booking menu and try again.'); }
  };
  return <button type="button" onClick={copy} className={PILL}>{done ? <Check size={15} /> : <Copy size={15} />} {done ? 'Copied' : 'Copy guest link'}</button>;
}

function Menu({ s, series, onEdit, onCancel, onCancelSeries }: { s: Session; series?: SeriesView; onEdit: () => void; onCancel: () => void; onCancelSeries: () => void }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); setConfirm(false); } };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const menu = useFocusScope(open, () => { setOpen(false); setConfirm(false); }, { trap: false });
  const item = MENU_ITEM;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`More for ${s.name}`} className={ICON_BTN_SM}><MoreHorizontal size={16} /></button>
      {open && (
        <div ref={menu} role="menu" aria-label={`Booking: ${s.name}`} onKeyDown={(e) => rovingKeyDown(e, '[role="menuitem"]', { orientation: 'vertical' })} className="absolute right-0 top-full z-20 mt-2 w-60 rounded-[14px] border-2 border-black bg-white p-1.5 shadow-[0_4px_0_0_#000]">
          <a role="menuitem" href={googleCalendarUrl(s)} target="_blank" rel="noreferrer" onClick={() => setOpen(false)} className={item}><CalendarPlus size={15} /> Add to Google Calendar</a>
          <button role="menuitem" type="button" onClick={() => { if (series) void downloadSeriesIcs(series.id, s.name).catch((e: unknown) => logger.warn('Series calendar file failed', e)); else downloadIcs(s); setOpen(false); }} className={item}><CalendarPlus size={15} /> {series ? 'Download series invite (.ics)' : 'Download invite (.ics)'}</button>
          <button role="menuitem" type="button" onClick={() => { setOpen(false); onEdit(); }} className={item}><Pencil size={15} /> {series ? 'Edit this date' : 'Edit booking'}</button>
          <Link role="menuitem" href={`/dashboard/schedule/${s.id}/registration`} onClick={() => setOpen(false)} className={item}><Users size={15} /> Audience registration</Link>
          <Link role="menuitem" href={`/dashboard/schedule/${s.id}/stream`} onClick={() => setOpen(false)} className={item}><Radio size={15} /> Stream listings</Link>
          <div role="separator" className="my-1 border-t border-[#E3E5E8]" />
          {confirm && series && (
            <>
              <button role="menuitem" type="button" onClick={() => { setOpen(false); setConfirm(false); onCancel(); }} className={`${item} font-medium text-[#C42A14]`}><Trash2 size={15} /> Cancel this date</button>
              <button role="menuitem" type="button" onClick={() => { setOpen(false); setConfirm(false); onCancelSeries(); }} className={`${item} font-medium text-[#C42A14]`}><Trash2 size={15} /> Cancel the whole series</button>
            </>
          )}
          {confirm && !series && <button role="menuitem" type="button" onClick={() => { setOpen(false); setConfirm(false); onCancel(); }} className={`${item} font-medium text-[#C42A14]`}><Trash2 size={15} /> Yes, cancel it</button>}
          {!confirm && <button role="menuitem" type="button" onClick={() => setConfirm(true)} className={item}><Trash2 size={15} /> Cancel booking</button>}
        </div>
      )}
    </div>
  );
}

function guests(s: Session): string {
  const opened = s.crew?.length ?? 0;
  const invited = s.invitees?.length ?? 0;
  if (opened) return `${opened} opened the link${invited > opened ? `, ${invited} invited` : ''}`;
  if (invited) return invited === 1 ? s.invitees[0].email : `${invited} guests: ${s.invitees.map((i) => i.email).join(', ')}`;
  return 'No guest added';
}

function Booking({ r, now, series, onEdit, onCancel, onCancelSeries, onInvite }: { r: Row; now: number; series?: SeriesView; onEdit: () => void; onCancel: () => void; onCancelSeries: () => void; onInvite: () => void }) {
  const { s, slot } = r;
  const on = now >= slot.start - 15 * 60000;
  return (
    <li className="grid gap-3 rounded-[18px] bg-[#F6F7F8] p-4 sm:grid-cols-[120px_minmax(0,1fr)_auto] sm:items-center sm:gap-5 sm:p-5">
      <div>
        <p className="font-tape-display text-[24px] font-medium leading-none tabular-nums">{clock(slot.start)}</p>
        <p className="mt-1 text-[14px] text-[#4A4E55]">{lengthLabel(slot.end - slot.start)} · {zoneName(s.timezone, slot.start)}</p>
      </div>
      <div className="min-w-0">
        <p className="truncate font-tape-display text-[22px] font-medium leading-tight">{s.name}</p>
        <p className="mt-1 truncate text-[14px] text-[#4A4E55]">
          <span className={on ? 'font-semibold text-black' : ''}>{untilLabel(slot, now)}</span> · {guests(s)}
        </p>
        {series && (
          <p data-testid="series-chip" className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">
            <Repeat size={12} aria-hidden /> {series.label}{s.seriesDetached ? ' · this date changed' : ''}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onInvite} className={BTN_SECONDARY}><UserPlus size={15} /> Invite</button>
        <Menu s={s} series={series} onEdit={onEdit} onCancel={onCancel} onCancelSeries={onCancelSeries} />
        <Link href={`/studio/${s.id}`} className={BTN_PRIMARY_SM}>Enter studio</Link>
      </div>
    </li>
  );
}

function Booked({ s, onDone, onInvite }: { s: Session; onDone: () => void; onInvite: () => void }) {
  return (
    <section aria-label="Booked" className="mb-8 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-[14px] font-medium"><span className="grid h-5 w-5 place-items-center rounded-full bg-[#C7F000]"><Check size={12} strokeWidth={3} /></span> Booked</p>
          <h2 className="mt-1 font-tape-display text-[26px] font-medium leading-tight">{s.name}</h2>
          <p className="mt-1 text-[15px] text-[#4A4E55]">{dayLabel(slotOf(s).start)}, {clock(slotOf(s).start)}.{s.invitees?.some((i) => i.invitedAt) ? ` Invite emailed to ${s.invitees.filter((i) => i.invitedAt).length} ${s.invitees.filter((i) => i.invitedAt).length === 1 ? 'person' : 'people'}, with a calendar invite; reminders go out a day and an hour before.` : ' Invite your guests: they join from any browser, no account needed.'}</p>
        </div>
        <button type="button" onClick={onDone} className={`rounded-full px-3 py-1.5 text-[14px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>Done</button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={onInvite} className={BTN_PRIMARY_SM}><UserPlus size={15} /> Invite people</button>
        <CopyLink s={s} />
        <a href={googleCalendarUrl(s)} target="_blank" rel="noreferrer" className={PILL}><CalendarPlus size={15} /> Add to Google Calendar</a>
        <button type="button" onClick={() => downloadIcs(s)} className={PILL}><CalendarPlus size={15} /> Download invite (.ics)</button>
      </div>
      <HowToConnect guide="calendar" label="Help with calendars" className="mt-3" />
    </section>
  );
}

export function SchedulePage() {
  const router = useRouter();
  const params = useSearchParams();
  const { sessions, loaded, error, refetchSessions, updateSession } = useSession();
  const failure = error && !loaded ? asLoadError(error) : null;
  const waiting = !loaded && !failure;
  const { showToast } = useToast();
  const { days, missed, now } = useBookings(sessions);
  const [form, setForm] = useState<{ editing?: Session; template?: Session } | null>(null);
  const [allSeries, setAllSeries] = useState<Record<string, SeriesView>>({});
  const loadSeries = useCallback(async () => {
    try { setAllSeries(Object.fromEntries((await listSeries()).map((x) => [x.id, x]))); }
    catch (e) { logger.warn('Series list failed', e); }
  }, []);
  useEffect(() => { void loadSeries(); }, [loadSeries, sessions]);
  const seriesOf = (s?: Session) => (s?.seriesId ? allSeries[s.seriesId] : undefined);
  const [bookedId, setBookedId] = useState<string | null>(null);
  const [inviteId, setInviteId] = useState<string | null>(null);

  // ?book=1 opens the form (home's "Book a session"); ?edit=<id> one booking; ?invite=<id> the invite panel (home's "Needs you").
  const editId = params.get('edit');
  const wantsBook = params.get('book');
  const inviteParam = params.get('invite');
  // ?next=<id>: "Schedule the next one" from the recap, the same show a week on.
  const nextParam = params.get('next');
  // Each request in the address is acted on once: the sessions list reloads after a booking, and the
  // address may still say ?book=1 then, which would open the form again over the confirmation.
  const handled = useRef('');
  useEffect(() => {
    const key = `${wantsBook ?? ''}|${inviteParam ?? ''}|${editId ?? ''}|${nextParam ?? ''}`;
    if (key === '|||') { handled.current = ''; return; }
    if (handled.current === key) return;
    if (wantsBook) { handled.current = key; setForm({}); router.replace('/dashboard/schedule'); return; }
    if (inviteParam) { handled.current = key; setInviteId(inviteParam); router.replace('/dashboard/schedule'); return; }
    const t = nextParam ? sessions.find((x) => x.id === nextParam) : undefined;
    if (t) { handled.current = key; setForm({ template: t }); router.replace('/dashboard/schedule'); return; }
    const s = sessions.find((x) => x.id === editId);
    if (s) { handled.current = key; setForm({ editing: s }); router.replace('/dashboard/schedule'); }
  }, [wantsBook, editId, inviteParam, nextParam, sessions, router]);
  const inviting = inviteId ? sessions.find((x) => x.id === inviteId) : undefined;

  const cancel = useCallback(async (s: Session) => {
    try { await updateSession(s.id, { status: 'cancelled' }); showToast('success', `${s.name} cancelled`); }
    catch { showToast('error', 'Could not cancel the booking. Try again.'); }
  }, [updateSession, showToast]);

  const cancelSeries = useCallback(async (s: Session) => {
    if (!s.seriesId) return;
    try { const n = await cancelWholeSeries(s.seriesId); await refetchSessions(); showToast('success', `${s.name}: the series is cancelled (${n} ${n === 1 ? 'date' : 'dates'})`); }
    catch { showToast('error', 'Could not cancel the series. Try again.'); }
  }, [refetchSessions, showToast]);

  const booked = bookedId ? sessions.find((s) => s.id === bookedId) : undefined;
  const count = days.reduce((n, d) => n + d.rows.length, 0);

  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="today" />
      <main className="mx-auto max-w-[1040px] px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-tape-display text-[44px] font-medium leading-none sm:text-[56px]">Bookings</h1>
            <p className="mt-2 text-[16px] text-[#4A4E55]">{!loaded ? '\u00a0' : count ? `${count} coming up` : 'Nothing booked yet'}</p>
          </div>
          <button type="button" onClick={() => setForm({})} className={`flex items-center gap-2 rounded-full border-2 border-black bg-[#C7F000] px-5 py-2.5 text-[15px] font-semibold shadow-[0_4px_0_0_#000] transition-transform active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] ${FOCUS}`}>
            <CalendarPlus size={17} /> Book a session
          </button>
        </div>

        {booked && <Booked s={booked} onDone={() => setBookedId(null)} onInvite={() => setInviteId(booked.id)} />}
        {inviting && <InviteSheet session={inviting} onClose={() => setInviteId(null)} />}

        {failure && <LoadFailed error={failure} what="your bookings" onRetry={() => void refetchSessions()} />}
        {waiting && <RowsSkeleton label="Loading your bookings" rows={3} frame={false} />}
        {loaded && days.length > 0 ? days.map((d) => (
          <section key={d.label} aria-label={d.label} className="mb-8">
            <h2 className="mb-3 text-[15px] font-semibold">{d.label}</h2>
            <ul className="space-y-3">
              {d.rows.map((r) => <Booking key={r.s.id} r={r} now={now} series={seriesOf(r.s)} onEdit={() => setForm({ editing: r.s })} onCancel={() => void cancel(r.s)} onCancelSeries={() => void cancelSeries(r.s)} onInvite={() => setInviteId(r.s.id)} />)}
            </ul>
          </section>
        )) : loaded && (
          <div className="rounded-[20px] border-2 border-dashed border-[#C9CDD2] p-8 text-center">
            <p className="font-tape-display text-[24px] font-medium">Plan your next recording</p>
            <p className="mx-auto mt-2 max-w-md text-[16px] text-[#4A4E55]">Pick a time, then send your guest one link. They join from the browser, no account needed.</p>
            <button type="button" onClick={() => setForm({})} className={`mx-auto mt-5 ${BTN_PRIMARY}`}><CalendarPlus size={16} /> Book a session</button>
          </div>
        )}

        {missed.length > 0 && (
          <details className="mt-10 border-t border-[#E3E5E8] pt-5">
            <summary className={`cursor-pointer rounded text-[15px] font-medium text-[#4A4E55] hover:text-black ${FOCUS}`}>Past bookings ({missed.length})</summary>
            <ul className="mt-3 divide-y divide-[#E3E5E8]">
              {missed.map((r) => (
                <li key={r.s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <span className="block truncate text-[16px] font-medium">{r.s.name}</span>
                    <span className="text-[14px] text-[#4A4E55]">{r.slot.start ? new Date(r.slot.start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}, {clock(r.slot.start)}</span>
                  </span>
                  <span className="flex gap-2">
                    <button type="button" onClick={() => setForm({ editing: r.s })} className={PILL}>Pick a new time</button>
                    <button type="button" onClick={() => void cancel(r.s)} className={PILL}>Remove from list</button>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        <p className="mt-10 text-[14px] text-[#6B6F76]">Takes you started on the spot are in your <Link href="/dashboard/library" className={`rounded underline underline-offset-2 hover:text-black ${FOCUS}`}>Library</Link>.</p>
      </main>

      {form && <BookingForm editing={form.editing} template={form.template} series={seriesOf(form.editing)} onClose={() => setForm(null)} onBooked={(id) => { setForm(null); setBookedId(id || null); void loadSeries(); }} />}
    </div>
  );
}
