'use client';

import Image from 'next/image';
import Link from 'next/link';
import { AlertTriangle, CalendarPlus, Check, Circle, Loader2, PauseCircle, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { takeFrame, type Booking, type InFlight, type Readiness, type Take, type TakeGroup } from './data';
import { Editable } from './Editable';
import { BTN_PRIMARY_SM, BTN_SECONDARY } from '../ui';
import { InviteSheet } from '../invite/InviteSheet';
import { TakeUploadNote } from './TakeUploadNote';
import { groupUploadLine, safetyLine } from '@/lib/recording/takeUploadView';
import { useSession } from '@/contexts/SessionContext';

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

export function Sheet({ upcoming, groups, inFlight, momentsByTake, onReview, renames }: { upcoming: Booking[]; groups: TakeGroup[]; inFlight: InFlight[]; momentsByTake: Map<string, number>; onReview: (takeId: string, title: string) => void; renames: Renames }) {
  return (
    <section aria-label="Your studio's call sheet">
      <ol className="border-l-2 border-black">
        {upcoming.length ? upcoming.map((b) => <BookingLine key={b.id} b={b} />) : <NothingBooked />}
        <li className="relative -ml-[2px] flex items-center gap-3 py-3" aria-label="Now">
          <span className="h-[2px] w-6 bg-[#FF3B1F]" />
          <span className="rounded-full bg-[#FF3B1F] px-2.5 py-0.5 text-[12px] font-semibold text-black">Now</span>
          <span className="h-[2px] flex-1 bg-[#FF3B1F]/25" />
        </li>
        {inFlight.length > 0 && <UploadingLine rows={inFlight} />}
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
  const { sessions } = useSession();
  const [inviting, setInviting] = useState(false);
  const session = sessions.find((x) => x.id === b.id);
  return (
    <Line when={<><span className="block font-tape-display text-[22px] font-medium text-black">{time(b.at)}</span>{day(b.at)}</>}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] bg-[#F6F7F8] p-4">
        <div className="min-w-0">
          <p className="truncate font-tape-display text-[22px] font-medium leading-tight">{b.name}</p>
          <p className="mt-1 text-[14px] text-[#4A4E55]">{b.started ? `Started ${Math.max(1, Math.round((Date.now() - b.at) / 60000))} min ago` : inWords(b.at)} · {guestsLine(b)}</p>
        </div>
        <div className="flex gap-2">
          {!b.started && session && <button type="button" onClick={() => setInviting(true)} className={BTN_SECONDARY}><UserPlus size={15} /> Invite</button>}
          {inviting && session && <InviteSheet session={session} onClose={() => setInviting(false)} />}
          <Link href={`/studio/${b.id}`} className={BTN_PRIMARY_SM}>{b.started ? 'Rejoin' : 'Enter studio'}</Link>
        </div>
        {b.people.length > 0 && (
          <ul className="w-full basis-full space-y-2 border-t border-[#E3E5E8] pt-3" aria-label={`Who is coming to ${b.name}`}>
            {b.people.map((p) => (
              <li key={p.userId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[14px]">
                <span className="font-medium">{p.name}{p.role === 'producer' && <span className="font-normal text-[#6B6F76]"> (producer)</span>}</span>
                <ReadyState p={p} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Line>
  );
}

function guestsLine(b: Booking): string {
  const opened = b.people.length;
  if (opened) return `${opened} opened the link${b.invitees > opened ? `, ${b.invitees} invited` : ''}`;
  return b.invitees ? `${b.invitees} guest${b.invitees === 1 ? '' : 's'} invited` : 'No guest invited yet';
}

/**
 * The furthest step this person has reached, in words (Riverside's backstage
 * list, Calendly's invitee status). A step not taken yet is grey, never red:
 * hours before a booking, not having checked a mic is normal.
 */
function ReadyState({ p }: { p: Readiness }) {
  const lime = <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} /></span>;
  if (p.here) return <span className="flex items-center gap-1.5 font-medium"><span className="h-2.5 w-2.5 rounded-full bg-[#C7F000] ring-2 ring-black" aria-hidden="true" /> In the studio</span>;
  if (p.check?.camera && p.check.mic) return <span className="flex items-center gap-1.5 font-medium">{lime} Camera and mic checked</span>;
  if (p.check) {
    const missing = !p.check.camera && !p.check.mic ? 'Camera off, mic not heard yet' : !p.check.mic ? 'Camera checked, mic not heard yet' : 'Mic checked, camera off';
    return <span className="flex items-center gap-1.5 text-[#4A4E55]"><AlertTriangle size={15} aria-hidden="true" /> {missing}</span>;
  }
  return <span className="flex items-center gap-1.5 text-[#4A4E55]"><Circle size={15} aria-hidden="true" /> Opened the link, no device check yet</span>;
}

function NothingBooked() {
  return (
    <Line when={<span className="block font-tape-display text-[22px] font-medium text-[#6B6F76]">Next</span>}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border-2 border-dashed border-[#C9CDD2] p-4">
        <p className="text-[16px] text-[#4A4E55]">Nothing booked. Pick a time and send your guest one link.</p>
        <Link href="/dashboard/schedule?book=1" className={BTN_SECONDARY}><CalendarPlus size={15} /> Book a session</Link>
      </div>
    </Line>
  );
}

/** A take's condition. An unfinished upload says where it stands (TakeUploadNote), never "keep it open" weeks later. */
function Safety({ t }: { t: Take }) {
  const n = t.tracks.length;
  if (t.upload) return <TakeUploadNote takeId={t.id} upload={t.upload} />;
  if (t.safety) {
    const s = safetyLine(t.safety);
    return s.tone === 'safe'
      ? <span className="flex items-center gap-1.5 font-medium"><span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} /></span> {s.text}</span>
      : <span className="flex items-center gap-1.5 font-medium"><AlertTriangle size={15} /> {s.text}</span>;
  }
  if (t.tracks.some((k) => k.status === 'error')) return <span className="flex items-center gap-1.5 font-medium text-[#C42A14]"><AlertTriangle size={15} /> A track did not finish</span>;
  if (t.status === 'processing' || t.tracks.some((k) => k.status === 'processing')) return <span className="flex items-center gap-1.5 text-[#4A4E55]"><Loader2 size={15} className="animate-spin" /> Uploading…</span>;
  return <span className="flex items-center gap-1.5 font-medium"><span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} /></span> {n ? `All ${n} track${n === 1 ? '' : 's'} safe` : 'Saved'}</span>;
}

function Frames({ takes }: { takes: Take[] }) {
  const shown = takes.slice(0, 3);
  return (
    <span className="relative block aspect-video w-full shrink-0 sm:w-[140px]">
      {shown.map((t, k) => {
        const frame = takeFrame(t.poster);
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
          <Link href={`/dashboard/library?show=${g.showId}`} aria-label={`Open ${g.showName}`} className={`rounded-[12px] ${FOCUS}`}><Frames takes={g.takes} /></Link>
          <div className="min-w-0 flex-1">
            <p className="text-[17px] font-medium"><Editable value={g.showName} label="Show name" className="text-[17px] font-medium" onSave={(n) => renames.show(g.showId, n)} /></p>
            {/* A one-take show named like its take would say the name twice: the second line goes then. */}
            {(many || takeName(lead).trim() !== g.showName.trim()) && <p className="text-[14px] text-[#6B6F76]">{many ? `${g.takes.length} takes` : takeName(lead)}</p>}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[14px]">
              <GroupSafety takes={g.takes} />
              {withMoments && (
                <button type="button" onClick={() => onReview(withMoments.id, g.showName)} className={BTN_PRIMARY_SM}>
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
  const upload = groupUploadLine(takes.map((t) => t.upload?.state));
  const busy = takes.filter((t) => !t.upload && (t.status === 'processing' || t.tracks.some((k) => k.status === 'processing'))).length;
  if (bad) return <span className="flex items-center gap-1.5 font-medium text-[#C42A14]"><AlertTriangle size={15} /> {bad} take{bad === 1 ? '' : 's'} need attention</span>;
  if (upload) return <span className={`flex items-center gap-1.5 ${upload.tone === 'failed' ? 'font-medium' : 'text-[#4A4E55]'}`}>{upload.spinner ? <Loader2 size={15} className="animate-spin" /> : upload.tone === 'failed' ? <AlertTriangle size={15} /> : <PauseCircle size={15} />} {upload.text}</span>;
  if (busy) return <span className="flex items-center gap-1.5 text-[#4A4E55]"><Loader2 size={15} className="animate-spin" /> Uploading {busy === 1 ? '1 take' : `${busy} takes`}…</span>;
  return <span className="flex items-center gap-1.5 font-medium"><span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#C7F000]"><Check size={11} strokeWidth={3} /></span> Every track safe</span>;
}

/**
 * Takes still on their way up, per person (Riverside's per-person upload %):
 * the one place the home says plainly whether everyone's work is safe yet,
 * and what to do when it isn't.
 */
/**
 * Takes still saving, as one calm line (owner: the old red box per person read
 * as an alarm). Expands to one row per person. Only a real failure is red; an
 * upload waiting on someone's computer is not an error: the crash journal
 * (lib/recording/takeJournal.ts) sends it when they open Cue again.
 */
function UploadingLine({ rows }: { rows: InFlight[] }) {
  const failed = rows.filter((r) => r.state === 'failed');
  const waiting = rows.filter((r) => r.state === 'stalled');
  const takes = new Set(rows.map((r) => r.takeKey.split(':')[0])).size;
  const people = [...new Set(rows.map((r) => r.person))];
  const headline = failed.length
    ? `${failed.length === 1 ? '1 upload' : `${failed.length} uploads`} didn’t finish`
    : waiting.length
      ? `${takes === 1 ? '1 take is' : `${takes} takes are`} waiting to finish saving`
      : `Saving ${takes === 1 ? '1 take' : `${takes} takes`}`;
  return (
    <Line when={<><span className="block font-tape-display text-[22px] font-medium text-black">Now</span>Saving</>}>
      <details className="group rounded-[18px] bg-[#F6F7F8] p-4" aria-live="polite">
        <summary className={`flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-3 gap-y-1 ${FOCUS}`}>
          <span className="text-[17px] font-medium">
            {failed.length > 0 && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-[#FF3B1F] align-middle" aria-hidden="true" />}
            {headline}
            <span className="font-normal text-[#4A4E55]"> · {people.slice(0, 3).join(', ')}{people.length > 3 ? ` +${people.length - 3}` : ''}</span>
          </span>
          <span className="text-[14px] text-[#4A4E55] group-open:hidden">Details</span>
          <span className="hidden text-[14px] text-[#4A4E55] group-open:inline">Hide</span>
        </summary>
        <ul className="mt-3 space-y-3 border-t border-black/10 pt-3">
          {rows.map((r) => {
            const pct = r.bytesTotal ? Math.min(99, Math.floor((r.bytesDone / r.bytesTotal) * 100)) : 0;
            return (
              <li key={r.takeKey} className="text-[14px]">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span><b className="font-semibold">{r.person}</b> <span className="text-[#4A4E55]">in {r.showName}</span></span>
                  <span className={`tabular-nums ${r.state === 'failed' ? 'font-semibold text-[#C42A14]' : 'text-[#4A4E55]'}`}>
                    {r.state === 'uploading' ? `${pct}%` : r.state === 'failed' ? 'Upload failed' : `${pct}%, waiting`}
                  </span>
                </div>
                {r.state === 'uploading' && (
                  <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-white" role="progressbar" aria-label={`${r.person}'s upload`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                    <span className="block h-full rounded-full bg-black" style={{ width: `${pct}%` }} />
                  </span>
                )}
                {r.state === 'stalled' && <p className="mt-1 text-[13px] text-[#4A4E55]">Kept on {r.person}&apos;s computer. It finishes saving when they open Cue again.</p>}
                {r.state === 'failed' && <p className="mt-1 text-[13px] text-[#4A4E55]">Ask {r.person} to open Cue again; it retries from what their computer kept.</p>}
              </li>
            );
          })}
        </ul>
      </details>
    </Line>
  );
}
