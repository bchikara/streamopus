'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Users, X } from 'lucide-react';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { useSession, type Session } from '@/contexts/SessionContext';
import { useLibrary } from '../library/data';
import { API_BASE_URL } from '@/lib/api-config';
import { clock, slotOf, zoneName } from './time';
import { CHECKBOX, SEGMENT, SEGMENTED } from '../ui';
import { RepeatFields, ScopeChoice, type RepeatState } from './RepeatFields';
import { DEFAULT_COUNT, repeatBody, type RepeatFreq } from '@/lib/series/repeat';
import { createSeries, editFollowing, type SeriesInput, type SeriesView } from '@/lib/series/seriesApi';
import { SeriesLinkReset } from './SeriesLinkReset';
import { BookingSetup } from './BookingSetup';
import { EntrySwitches } from '../invite/EntrySwitches';
import { defaultBookingName } from '@/lib/schedule/bookingName';

/**
 * Booking a session: the few things a host decides when planning an
 * episode (Riverside's "Schedule a recording", Calendly's event form): what
 * it is, when, how long, who is coming. Scenes and stream keys belong to
 * Setups; a show may name one of them as where it streams (BookingSetup). The
 * name is optional: left empty it becomes "<Show> with <guest>" or the day and
 * time, shown as the placeholder (Google Calendar, Calendly). Opens as a
 * drawer from the right so the list stays in view.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const FIELD = `w-full rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2.5 text-[16px] ${FOCUS}`;
const LENGTHS = [30, 45, 60, 90, 120, 180];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Audience registration in the booking itself (Zoom Webinar and Livestorm ask
 * "Registration required" on the schedule form): a new booking can go straight
 * to its registration page once saved; a saved one links to it.
 */
function RegistrationOption({ editingId, on, setOn }: { editingId?: string; on: boolean; setOn: (v: boolean) => void }) {
  if (editingId) {
    return (
      <Link href={`/dashboard/schedule/${editingId}/registration`} className={`inline-flex items-center gap-1.5 rounded text-[14px] font-medium underline underline-offset-2 hover:text-black ${FOCUS}`}>
        <Users size={15} aria-hidden /> Audience registration
      </Link>
    );
  }
  return (
    <label className="flex items-start gap-2.5 text-[14px]">
      <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} className={`${CHECKBOX} mt-0.5`} />
      <span><span className="font-medium">Audience registration</span><span className="block text-[#4A4E55]">After booking, open its sign-up page for viewers: questions, reminders, who came.</span></span>
    </label>
  );
}

async function emailInvites(sessionId: string, emails: string[]) {
  const token = localStorage.getItem('token');
  const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/invites`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ emails, role: 'guest' }) });
  if (!r.ok) throw new Error(String(r.status));
}
const ymdOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addMinutes = (hm: string, m: number) => {
  const [h, mi] = hm.split(':').map(Number);
  const t = (h * 60 + mi + m) % 1440;
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};

/** Tomorrow at the next whole hour of the working day: the usual time someone books for. */
function defaults() {
  const d = new Date(); d.setDate(d.getDate() + 1);
  return { date: ymdOf(d), start: '10:00' };
}

/** "Schedule the next one" from the recap: the same show a week on (or tomorrow if that has passed). */
function nextDay(template: Session): string {
  const [y, m, d] = String(template.date).slice(0, 10).split('-').map(Number);
  const week = new Date(y, m - 1, d + 7);
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  return ymdOf(week > tomorrow ? week : tomorrow);
}

/** The Repeat fields' start: off for a new booking; a date of a series starts from the series' rule, its count what is left. */
function repeatStart(editing: Session | undefined, series: SeriesView | undefined): RepeatState {
  if (!editing?.seriesId || !series) return { repeat: 'none', endKind: 'count', count: DEFAULT_COUNT, until: '' };
  const left = series.rule.count ? Math.max(2, series.rule.count - (editing.seriesIndex ?? 0)) : DEFAULT_COUNT;
  return { repeat: series.rule.freq, endKind: series.rule.until ? 'until' : 'count', count: left, until: series.rule.until ?? '' };
}

function minutesBetween(start: string, end: string): number {
  const toM = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
  const diff = toM(end) - toM(start);
  return diff > 0 ? diff : diff + 1440;
}

export function BookingForm({ editing, template, series, onClose, onBooked }: { editing?: Session; template?: Session; series?: SeriesView; onClose: () => void; onBooked: (id: string) => void }) {
  const { createSession, createProject, updateSession, refetchSessions } = useSession();
  const { data: library } = useLibrary();
  const zones = useMemo(() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } }, []);
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const first = defaults();

  const from = editing ?? template;
  const [name, setName] = useState(from?.name ?? '');
  // A meeting is transcribed and never recorded; fixed once booked.
  const [kind, setKind] = useState<'show' | 'meeting'>(editing?.kind === 'meeting' ? 'meeting' : 'show');
  const [waitingRoom, setWaitingRoom] = useState(false);
  // A studio: guests by the link wait for the host's yes unless turned off (backend utils/meetingRoom.ts startingRoom).
  const [guestsWait, setGuestsWait] = useState(true);
  // A meeting starts as just a call unless notes are chosen (mtg-plain-call); the host can turn them on in the call.
  const [notes, setNotes] = useState<'off' | 'on'>('off');
  const [date, setDate] = useState(editing ? String(editing.date).slice(0, 10) : template ? nextDay(template) : first.date);
  const [start, setStart] = useState(from?.startTime ?? first.start);
  const [length, setLength] = useState(from ? minutesBetween(from.startTime, from.endTime) : 60);
  const [zone, setZone] = useState(from?.timezone || browserZone);
  const [pickZone, setPickZone] = useState(false);
  const [showId, setShowId] = useState(from?.projectId ?? '');
  const [guests, setGuests] = useState<string[]>(from?.invitees?.filter((i) => i.role !== 'audience').map((i) => i.email) ?? []);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState(from?.description ?? '');
  const [rep, setRep] = useState<RepeatState>(() => repeatStart(editing, series));
  // A date of a repeating booking: change only it, or it and the dates after it (Google Calendar).
  const [scope, setScope] = useState<'one' | 'following'>('one');
  const inSeries = Boolean(editing?.seriesId && series);
  const following = inSeries && scope === 'following';
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [register, setRegister] = useState(false);
  const bookedSetup = from?.live?.setupId ?? '';
  const [setupId, setSetupId] = useState(bookedSetup);
  const router = useRouter();
  const nameRef = useRef<HTMLInputElement>(null);

  const panel = useFocusScope<HTMLFormElement>(true, onClose);
  useEffect(() => { nameRef.current?.focus(); }, []);
  // Which field the error is about, so it is marked invalid and reads the message (WCAG 3.3.1).
  const errAt = !error ? null : /email address/.test(error) ? 'guests' : /name/.test(error) ? 'name' : /time/.test(error) ? 'time' : null;
  const invalid = (field: string) => (errAt === field ? { 'aria-invalid': true, 'aria-describedby': 'b-error' } : {});

  const typed = draft.split(/[\s,;]+/).filter((e) => EMAIL.test(e));
  const fallbackName = defaultBookingName({ kind, showName: library?.shows.find((s) => s.id === showId)?.name, guests: [...guests, ...typed], date, start });
  // Where it streams: shows only. A repeating booking carries it on the series, so every date the server
  // makes streams there too (ux-booking-series-setup); "this one" changes only that date, as Google Calendar does.
  const canStream = kind === 'show';
  const setupField = !canStream ? {} : editing ? (setupId !== bookedSetup ? { setupId } : {}) : setupId ? { setupId } : {};
  const lengths = LENGTHS.includes(length) ? LENGTHS : [...LENGTHS, length].sort((a, b) => a - b);
  const slot = slotOf({ date, startTime: start, endTime: addMinutes(start, length), timezone: zone });
  const inPast = slot.end < Date.now();

  const addGuest = (raw: string) => {
    const emails = raw.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
    const bad = emails.find((e) => !EMAIL.test(e));
    if (bad) { setError(`${bad} is not an email address`); return false; }
    setGuests((g) => [...g, ...emails.filter((e) => !g.includes(e))]);
    setDraft(''); setError('');
    return true;
  };

  const save = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    if (draft.trim() && !addGuest(draft)) return;
    if (inPast) { setError('That time has already passed. Pick a later time.'); return; }
    const all = draft.trim() ? [...guests, ...draft.split(/[\s,;]+/).filter(Boolean)] : guests;
    if ((!editing && rep.repeat !== 'none') || following) { await saveSeries(all); return; }
    const input = {
      name: name.trim() || fallbackName, date, startTime: start, endTime: addMinutes(start, length), timezone: zone,
      description: note.trim() || undefined,
      invitees: all.map((email) => ({ email, role: editing?.invitees?.find((i) => i.email === email)?.role ?? ('guest' as const) })),
    };
    setSaving(true); setError('');
    try {
      let id: string;
      if (editing) { await updateSession(editing.id, { ...input, ...setupField, ...(showId && showId !== editing.projectId ? { projectId: showId } : {}) }); id = editing.id; }
      else { id = (await createSession({ ...input, ...setupField, kind, ...(kind === 'meeting' ? { meetingNotes: notes, ...(waitingRoom ? { waitingRoom: true } : {}) } : { waitingRoom: guestsWait }) }, showId || undefined)).id; }
      // Riverside and Calendly email guests at booking; only people not emailed before get one.
      const fresh = all.map((e) => e.toLowerCase()).filter((e) => !editing?.invitees?.some((i) => i.email.toLowerCase() === e && i.invitedAt));
      if (fresh.length) await emailInvites(id, fresh).catch(() => undefined);
      await refetchSessions();
      if (register && !editing && kind === 'show') { router.push(`/dashboard/schedule/${id}/registration`); return; }
      onBooked(id);
    } catch (err) {
      setError(err instanceof Error && err.message !== 'Request failed' ? err.message : 'Could not save the booking. Check your connection and try again.');
    } finally { setSaving(false); }
  };

  /** A new series, or "this and following" on a date of one (lib/series/seriesApi.ts). */
  const saveSeries = async (all: string[]) => {
    const freq = (rep.repeat === 'none' ? series?.rule.freq ?? 'weekly' : rep.repeat) as RepeatFreq;
    const body = repeatBody(freq, rep.endKind === 'count' ? { kind: 'count', count: rep.count } : { kind: 'until', until: rep.until }, date);
    if (!body.ok) { setError(body.error); return; }
    const input: SeriesInput = {
      name: name.trim() || fallbackName, date, startTime: start, endTime: addMinutes(start, length), timezone: zone, description: note.trim() || undefined, kind, ...(kind === 'meeting' ? { meetingNotes: notes } : {}),
      invitees: all.map((email) => ({ email, role: editing?.invitees?.find((i) => i.email === email)?.role ?? ('guest' as const) })),
      repeat: body.repeat,
      ...setupField,
    };
    setSaving(true); setError('');
    try {
      let id: string | null;
      if (editing && series) { await editFollowing(series.id, editing.id, input); id = editing.id; }
      else { id = (await createSeries(showId || (await createProject(input.name, input.description)), input)).firstId; }
      await refetchSessions();
      if (id && register && !editing && kind === 'show') { router.push(`/dashboard/schedule/${id}/registration`); return; }
      onBooked(id ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the series. Check your connection and try again.');
    } finally { setSaving(false); }
  };

  const label = 'mb-1.5 block text-[14px] font-medium';
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form ref={panel} role="dialog" aria-modal="true" aria-labelledby="b-title" onSubmit={save} className="flex h-full w-full max-w-[460px] flex-col border-l-2 border-black bg-white">
        <div className="flex items-center justify-between border-b border-[#E3E5E8] px-6 py-4">
          <h2 id="b-title" className="font-tape-display text-[26px] font-medium">{editing ? (inSeries ? 'Edit this date' : 'Edit booking') : template ? 'Book the next one' : 'Book a session'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={18} /></button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <div>
            <label htmlFor="b-name" className={label}>What is it? <span className="font-normal text-[#6B6F76]">(optional)</span></label>
            <input id="b-name" ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} placeholder={fallbackName} maxLength={120} aria-describedby="b-name-help" {...invalid('name')} className={FIELD} data-testid="booking-name" />
            <p id="b-name-help" className="mt-1.5 text-[14px] text-[#4A4E55]">Left empty, it is called <span data-testid="booking-default-name">{fallbackName}</span>.</p>
          </div>

          {!editing && (
            <div role="radiogroup" aria-label="Kind" className="flex flex-wrap items-center gap-3">
              <span className="text-[14px] font-medium">Kind</span>
              <div className={SEGMENTED}>
                {(['show', 'meeting'] as const).map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={SEGMENT}>{k === 'show' ? 'Recording' : 'Meeting'}</button>
                ))}
              </div>
              {kind === 'meeting' && <p className="w-full text-[13px] text-[#4A4E55]">Everyone can talk and share video, hundreds at once. Nothing is recorded unless you press Record.</p>}
              {kind === 'meeting' && <NotesChoice notes={notes} onChange={setNotes} />}
              {kind === 'meeting' && (
                <label className="flex w-full items-center gap-2 text-[14px]">
                  <input type="checkbox" checked={waitingRoom} onChange={(e) => setWaitingRoom(e.target.checked)} className={CHECKBOX} />
                  Waiting room: you let each person in
                </label>
              )}
              {kind === 'show' && (
                <label className="flex w-full items-center gap-2 text-[14px]">
                  <input type="checkbox" checked={guestsWait} onChange={(e) => setGuestsWait(e.target.checked)} className={CHECKBOX} data-testid="booking-guests-wait" />
                  Guests wait until you let them in
                </label>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="b-date" className={label}>Day</label>
              <input id="b-date" type="date" value={date} min={ymdOf(new Date())} onChange={(e) => setDate(e.target.value)} required className={FIELD} />
            </div>
            <div>
              <label htmlFor="b-time" className={label}>Starts</label>
              <input id="b-time" type="time" step={300} value={start} onChange={(e) => setStart(e.target.value)} required {...invalid('time')} className={FIELD} />
            </div>
          </div>

          <div>
            <label htmlFor="b-length" className={label}>How long</label>
            <select id="b-length" value={length} onChange={(e) => setLength(Number(e.target.value))} className={FIELD}>
              {lengths.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`}</option>)}
            </select>
            <p id="b-ends" className="mt-1.5 text-[14px] text-[#4A4E55]">
              Ends at {clock(slot.end)} {zoneName(zone, slot.start)}.{' '}
              {pickZone ? null : <button type="button" onClick={() => setPickZone(true)} className={`rounded underline underline-offset-2 hover:text-black ${FOCUS}`}>Change time zone</button>}
            </p>
            {pickZone && zones.length > 0 && (
              <select aria-label="Time zone" value={zone} onChange={(e) => setZone(e.target.value)} className={`${FIELD} mt-2`}>
                {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
              </select>
            )}
          </div>

          {(!editing || following) && <RepeatFields day={date} value={rep} onChange={setRep} allowNone={!following} />}

          {inSeries && series && <SeriesLinkReset series={series} />}

          {library && library.shows.length > 0 && (
            <div>
              <label htmlFor="b-show" className={label}>Show</label>
              <select id="b-show" value={showId} onChange={(e) => setShowId(e.target.value)} className={FIELD}>
                <option value="">A new show named after this booking</option>
                {library.shows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <p className="mt-1.5 text-[14px] text-[#4A4E55]">Takes from this session are saved with the show in your library.</p>
            </div>
          )}

          <div>
            <label htmlFor="b-guests" className={label}>Guests <span className="font-normal text-[#6B6F76]">(optional)</span></label>
            {guests.length > 0 && (
              <ul className="mb-2 flex flex-wrap gap-2" aria-label="Guests">
                {guests.map((g) => (
                  <li key={g} className="flex items-center gap-1 rounded-full bg-[#F6F7F8] py-1 pl-3 pr-1 text-[14px]">
                    {g}
                    <button type="button" onClick={() => setGuests((all) => all.filter((x) => x !== g))} aria-label={`Remove ${g}`} className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#E3E5E8] ${FOCUS}`}><X size={13} /></button>
                  </li>
                ))}
              </ul>
            )}
            <input id="b-guests" type="email" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ',') && draft.trim()) { e.preventDefault(); addGuest(draft); } }} onBlur={() => { if (draft.trim()) addGuest(draft); }} placeholder="sam@example.com" aria-describedby={errAt === 'guests' ? 'b-error b-guests-help' : 'b-guests-help'} aria-invalid={errAt === 'guests' || undefined} className={FIELD} />
            <p id="b-guests-help" className="mt-1.5 text-[14px] text-[#4A4E55]">We email each guest the link and a calendar invite when you book, then remind them a day and an hour before.</p>
          </div>

          {canStream && <BookingSetup value={setupId} onChange={setSetupId} reach={(!editing && rep.repeat !== 'none') || following ? 'series' : inSeries ? 'date' : undefined} />}

          {kind === 'show' && <RegistrationOption editingId={editing?.id} on={register} setOn={setRegister} />}
          {editing && <EntrySwitches sessionId={editing.id} />}

          <div>
            <label htmlFor="b-note" className={label}>Note for guests <span className="font-normal text-[#6B6F76]">(optional)</span></label>
            <textarea id="b-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} placeholder="Wear headphones. We'll talk about the launch." aria-describedby="b-note-help" className={`${FIELD} resize-none`} />
            <p id="b-note-help" className="mt-1.5 text-[14px] text-[#4A4E55]">Goes into the calendar invite.</p>
          </div>
        </div>

        <div className="border-t border-[#E3E5E8] px-6 py-4">
          {inSeries && <div className="mb-3"><ScopeChoice value={scope} onChange={setScope} label="Change" /></div>}
          {error && <p id="b-error" role="alert" className="mb-3 text-[14px] font-medium text-[#C42A14]">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className={`rounded-full border-[1.5px] border-black px-5 py-2.5 text-[15px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>Cancel</button>
            <button type="submit" disabled={saving} className={`rounded-full border-2 border-black bg-[#C7F000] px-5 py-2.5 text-[15px] font-semibold shadow-[0_4px_0_0_#000] transition-transform active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] disabled:opacity-60 ${FOCUS}`}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Book it'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

/**
 * Notes: Off / On for a booked meeting (mtg-plain-call). Zoom and Teams put "start the summary /
 * transcription automatically" in the meeting's own options, off by default; so does this.
 */
function NotesChoice({ notes, onChange }: { notes: 'off' | 'on'; onChange: (v: 'off' | 'on') => void }) {
  return (
    <div role="radiogroup" aria-label="Notes" className="flex w-full flex-wrap items-center gap-3" data-testid="booking-notes">
      <span className="text-[14px] font-medium">Notes</span>
      <div className={SEGMENTED}>
        {(['off', 'on'] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={notes === v} onClick={() => onChange(v)} className={SEGMENT}>{v === 'off' ? 'Off' : 'On'}</button>
        ))}
      </div>
      <p className="w-full text-[13px] text-[#4A4E55]">{notes === 'on' ? 'Transcribed live, with the assistant. Everyone is told when they join.' : 'Just a call: no transcript. You can turn on notes during the call.'}</p>
    </div>
  );
}
