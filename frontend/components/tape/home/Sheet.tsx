'use client';

import Image from 'next/image';
import Link from 'next/link';
import { AlertTriangle, CalendarPlus, Check, Loader2, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { takeFrame, type Booking, type Take, type TakeGroup } from './data';
import { Editable } from './Editable';

export interface Renames { show: (id: string, name: string) => Promise<boolean>; take: (id: string, name: string) => Promise<boolean> }

/** Recordings are stored with their file name; show a human name until someone renames them. */
export const takeName = (t: Take) => (/_rec-|\.(webm|mp4|mp3|wav)$/i.test(t.name) ? `Take at ${new Date(t.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : t.name);

/**
 * The call sheet (film production's daily sheet, set in Funnel Display):
 * what is booked next above a "now" line, what was recorded below it. Each
 * line states its condition in words, and every take says whether all of its
 * tracks are safe, which is the question creators worry about most.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const day = (at: number) => {
  const d = new Date(at); const t = new Date();
  if (d.toDateString() === t.toDateString()) return 'Today';
  const y = new Date(t); y.setDate(t.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  const n = new Date(t); n.setDate(t.getDate() + 1);
  if (d.toDateString() === n.toDateString()) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() === t.getFullYear() ? {} : { year: 'numeric' }) });
};
function when(at: number): { big: string; small: string } {
  const m = Math.round((Date.now() - at) / 60000);
  if (m >= 0 && m < 60) return { big: m < 1 ? 'Just now' : `${m} min ago`, small: time(at) };
  if (m >= 60 && m < 12 * 60) return { big: `${Math.round(m / 60)} h ago`, small: time(at) };
  return { big: time(at), small: day(at) };
}
const mins = (sec: number) => (sec >= 60 ? `${Math.round(sec / 60)} min` : `${Math.round(sec)} sec`);

function inWords(at: number): string {
  const m = Math.round((at - Date.now()) / 60000);
  if (m <= 0) return 'Starting now';
  if (m < 60) return `Starts in ${m} min`;
  if (m < 24 * 60) return `Starts in ${Math.round(m / 60)} h`;
  return day(at);
}

export function Sheet({ upcoming, groups, momentsByTake, onReview, renames }: { upcoming: Booking[]; groups: TakeGroup[]; momentsByTake: Map<string, number>; onReview: (takeId: string, title: string) => void; renames: Renames }) {
  return (
    <section aria-label="Your studio's call sheet">
      <ol className="border-l-2 border-black">
        {upcoming.length ? upcoming.map((b) => <BookingLine key={b.id} b={b} />) : <NothingBooked />}
        <li className="relative -ml-[2px] flex items-center gap-3 py-3" aria-label="Now">
          <span className="h-[2px] w-6 bg-[#FF3B1F]" />
          <span className="rounded-full bg-[#FF3B1F] px-2.5 py-0.5 text-[12px] font-semibold text-white">Now</span>
          <span className="h-[2px] flex-1 bg-[#FF3B1F]/25" />
        </li>
        {groups.map((g) => <GroupLine key={g.key} g={g} momentsByTake={momentsByTake} onReview={onReview} renames={renames} />)}
      </ol>
    </section>
  );
}

function Line({ when, children }: { when: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="grid gap-2 py-4 pl-5 sm:grid-cols-[112px_minmax(0,1fr)] sm:gap-4">
      <span className="pt-0.5 text-[14px] tabular-nums text-[#4A4E55]">{when}</span>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

function BookingLine({ b }: { b: Booking }) {
  return (
    <Line when={<><span className="block font-tape-display text-[22px] font-medium text-black">{time(b.at)}</span>{day(b.at)}</>}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] bg-[#F6F7F8] p-4">
        <div className="min-w-0">
          <p className="truncate font-tape-display text-[22px] font-medium leading-tight">{b.name}</p>
          <p className="mt-1 text-[14px] text-[#4A4E55]">{b.started ? `Started ${Math.max(1, Math.round((Date.now() - b.at) / 60000))} min ago` : inWords(b.at)} · {b.invitees ? `${b.invitees} guest${b.invitees === 1 ? '' : 's'} invited` : 'No guest invited yet'}</p>
        </div>
        <div className="flex gap-2">
          {!b.invitees && !b.started && <Link href="/dashboard/schedule" className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] font-medium ${FOCUS}`}><UserPlus size={15} /> Invite</Link>}
          <Link href={`/studio/${b.id}`} className={`rounded-full bg-black px-4 py-2 text-[14px] font-medium text-white hover:bg-[#2a2a2a] ${FOCUS}`}>{b.started ? 'Rejoin' : 'Enter studio'}</Link>
        </div>
      </div>
    </Line>
  );
}

function NothingBooked() {
  return (
    <Line when={<span className="block font-tape-display text-[22px] font-medium text-[#9AA0A8]">Next</span>}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border-2 border-dashed border-[#C9CDD2] p-4">
        <p className="text-[16px] text-[#4A4E55]">Nothing booked. Pick a time and send your guest one link.</p>
        <Link href="/dashboard/schedule" className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-4 py-2 text-[14px] font-medium hover:bg-black hover:text-white ${FOCUS}`}><CalendarPlus size={15} /> Book a session</Link>
      </div>
    </Line>
  );
}

function Safety({ t }: { t: Take }) {
  const n = t.tracks.length;
  if (t.tracks.some((k) => k.status === 'error')) return <span className="flex items-center gap-1.5 font-medium text-[#C42A14]"><AlertTriangle size={15} /> A track did not finish</span>;
  if (t.status === 'processing' || t.tracks.some((k) => k.status === 'processing')) return <span className="flex items-center gap-1.5 text-[#4A4E55]"><Loader2 size={15} className="animate-spin" /> Still uploading, keep it open</span>;
  return <span className="flex items-center gap-1.5 font-medium"><span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} /></span> {n ? `All ${n} track${n === 1 ? '' : 's'} safe` : 'Saved'}</span>;
}

function Frames({ takes }: { takes: Take[] }) {
  const shown = takes.slice(0, 3);
  return (
    <span className="relative block aspect-video w-full shrink-0 sm:w-[140px]">
      {shown.map((t, k) => {
        const frame = takeFrame(t.id, t.thumbnail);
        const back = shown.length - 1 - k;
        return (
          <span key={t.id} className="absolute inset-0 overflow-hidden rounded-[12px] border-2 border-white bg-[#2B2E33] shadow-sm" style={{ transform: `translate(${back * 6}px, ${-back * 6}px)`, zIndex: k }}>
            {frame && <Image src={frame} alt="" fill sizes="(min-width: 640px) 140px, 90vw" unoptimized className="object-cover" />}
          </span>
        );
      })}
      <span className="absolute bottom-1.5 right-1.5 z-10 rounded bg-black/70 px-1.5 text-[11px] tabular-nums text-white">{mins(takes.reduce((n, t) => n + t.duration, 0))}</span>
    </span>
  );
}

function GroupLine({ g, momentsByTake, onReview, renames }: { g: TakeGroup; momentsByTake: Map<string, number>; onReview: (takeId: string, title: string) => void; renames: Renames }) {
  const [open, setOpen] = useState(false);
  const w = when(g.at);
  const many = g.takes.length > 1;
  const withMoments = g.takes.find((t) => (momentsByTake.get(t.id) ?? 0) > 0);
  const moments = g.takes.reduce((n, t) => n + (momentsByTake.get(t.id) ?? 0), 0);
  const lead = g.takes[0];
  return (
    <Line when={<><span className="block font-tape-display text-[22px] font-medium text-black">{w.big}</span>{w.small}</>}>
      <div className="rounded-[18px] p-2 pr-3 transition-colors hover:bg-[#F6F7F8]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
          <Link href={`/dashboard/projects/${g.showId}`} aria-label={`Open ${g.showName}`} className={`rounded-[12px] ${FOCUS}`}><Frames takes={g.takes} /></Link>
          <div className="min-w-0 flex-1">
            <p className="text-[17px] font-medium"><Editable value={g.showName} label="Show name" className="text-[17px] font-medium" onSave={(n) => renames.show(g.showId, n)} /></p>
            <p className="text-[14px] text-[#6B6F76]">{many ? `${g.takes.length} takes` : takeName(lead)}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[14px]">
              <GroupSafety takes={g.takes} />
              {withMoments && (
                <button type="button" onClick={() => onReview(withMoments.id, g.showName)} className={`rounded-full border-2 border-black bg-[#C7F000] px-3 py-1 text-[13px] font-semibold hover:shadow-[0_3px_0_0_#000] ${FOCUS}`}>
                  Review {moments} moment{moments === 1 ? '' : 's'}
                </button>
              )}
              {many && (
                <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`flex items-center gap-1 rounded text-[13px] font-medium text-[#4A4E55] hover:text-black ${FOCUS}`}>
                  {open ? 'Hide takes' : 'Show takes'} <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
              )}
            </div>
          </div>
        </div>
        {open && (
          <ul className="mt-3 space-y-1 border-t border-[#E3E5E8] pt-3">
            {g.takes.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 text-[14px]">
                <span className="flex min-w-0 items-center gap-2 text-[#4A4E55]"><Editable value={takeName(t)} label="Take name" className="text-[14px]" onSave={(n) => renames.take(t.id, n)} /><span className="shrink-0 tabular-nums">· {mins(t.duration)}</span></span>
                <Safety t={t} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Line>
  );
}

function GroupSafety({ takes }: { takes: Take[] }) {
  if (takes.length === 1) return <Safety t={takes[0]} />;
  const bad = takes.filter((t) => t.tracks.some((k) => k.status === 'error')).length;
  const busy = takes.filter((t) => t.status === 'processing' || t.tracks.some((k) => k.status === 'processing')).length;
  if (bad) return <span className="flex items-center gap-1.5 font-medium text-[#C42A14]"><AlertTriangle size={15} /> {bad} take{bad === 1 ? '' : 's'} need attention</span>;
  if (busy) return <span className="flex items-center gap-1.5 text-[#4A4E55]"><Loader2 size={15} className="animate-spin" /> {busy} still uploading</span>;
  return <span className="flex items-center gap-1.5 font-medium"><span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} /></span> Every track safe</span>;
}
