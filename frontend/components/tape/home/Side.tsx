'use client';

import { useEffect, useState } from 'react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, SEGMENT, SEGMENTED } from '../ui';
import Image from 'next/image';
import Link from 'next/link';
import { CalendarPlus, ChevronRight, FileText, Clock, Link2, Loader2, Mic, MicOff, Radio, Trash2, Users, Video, VideoOff } from 'lucide-react';
import { Avatar } from '@/components/cue/Avatar';
import { API_BASE_URL } from '@/lib/api-config';
import type { Need, Present, Show } from './data';

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

/**
 * The console: the few actions that start work, as physical keys (Teenage
 * Engineering / Raycast: one big primary control, shortcuts printed on the
 * keys so people learn them). Red belongs to Record only.
 */
export function Console({ onRecord, onInvite, onGoLive, onMeeting, busy, show = { goLive: true, book: true, guestLink: true } }: { onRecord: () => void; onInvite: () => void; onGoLive: () => void; onMeeting?: (notes: boolean) => void; busy: 'record' | 'invite' | 'meeting' | null; /** Which keys lead, from the start answers (lib/onboarding/defaults); every action stays in the command menu. */ show?: { goLive: boolean; book: boolean; guestLink: boolean } }) {
  const key = 'flex w-full items-center justify-between rounded-[16px] border-2 border-black bg-white px-4 py-3.5 text-[16px] font-semibold shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000] disabled:opacity-70';
  // Shortcut chips only where a keyboard is likely: hidden on touch screens and below md (Linear and Raycast show key hints on desktop only).
  const kbd = 'hidden rounded-md border border-[#C9CDD2] px-1.5 text-[12px] font-medium text-[#6B6F76] [@media(hover:hover)_and_(min-width:768px)]:inline';
  return (
    <section aria-label="Start" className="rounded-[24px] bg-[#F6F7F8] p-4">
      <button type="button" onClick={onRecord} disabled={busy === 'record'} className={`${key} !bg-[#FF3B1F] py-6 text-[20px] text-black ${FOCUS}`}>
        <span className="flex items-center gap-3">
          {busy === 'record' ? <Loader2 size={20} className="animate-spin" /> : <span className="h-5 w-5 rounded-full border-[3px] border-white bg-white/25" />}
          {busy === 'record' ? 'Opening the green room' : 'Record'}
        </span>
        <span className="hidden rounded-md border border-white/50 px-1.5 text-[12px] font-medium text-white/85 [@media(hover:hover)_and_(min-width:768px)]:inline">R</span>
      </button>
      {(show.goLive || show.book) && (
        <div className={`mt-3 grid gap-3 ${show.goLive && show.book ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {show.goLive && <button type="button" onClick={onGoLive} className={`${key} ${FOCUS}`}><span className="flex items-center gap-2"><Radio size={18} /> Go live</span><span className={kbd}>L</span></button>}
          {show.book && <Link href="/dashboard/schedule?book=1" className={`${key} ${FOCUS}`}><span className="flex items-center gap-2"><CalendarPlus size={18} /> Book</span><span className={kbd}>B</span></Link>}
        </div>
      )}
      {show.guestLink && (
        <button type="button" onClick={onInvite} disabled={busy === 'invite'} className={`${key} mt-3 ${FOCUS}`}>
          <span className="flex items-center gap-2">{busy === 'invite' ? <Loader2 size={18} className="animate-spin" /> : <Link2 size={18} />} Copy guest link</span>
          <span className={kbd}>I</span>
        </button>
      )}
      {onMeeting && <MeetingKey onMeeting={onMeeting} busy={busy === 'meeting'} keyClass={`${key} mt-2 ${FOCUS}`} />}
    </section>
  );
}

const NOTES_KEY = 'cue:meeting-notes';

/**
 * Start a meeting as "Just a call" or "With notes" (mtg-plain-call). Google Meet, Zoom and Teams all
 * start a call with notes off and put the switch next to the meeting, not in settings; the last
 * choice is kept on this device so a team that always takes notes picks it once.
 */
function MeetingKey({ onMeeting, busy, keyClass }: { onMeeting: (notes: boolean) => void; busy: boolean; keyClass: string }) {
  const [notes, setNotes] = useState(false);
  useEffect(() => { try { setNotes(localStorage.getItem(NOTES_KEY) === 'on'); } catch { /* default: just a call */ } }, []);
  const pick = (v: boolean) => { setNotes(v); try { localStorage.setItem(NOTES_KEY, v ? 'on' : 'off'); } catch { /* kept for this visit only */ } };
  return (
    <div className="mt-3" data-testid="home-meeting">
      <div role="radiogroup" aria-label="Meeting notes" className={`${SEGMENTED} w-fit`}>
        <button type="button" role="radio" aria-checked={!notes} onClick={() => pick(false)} className={SEGMENT}>Just a call</button>
        <button type="button" role="radio" aria-checked={notes} onClick={() => pick(true)} className={SEGMENT}>With notes</button>
      </div>
      <button type="button" onClick={() => onMeeting(notes)} disabled={busy} className={keyClass}>
        <span className="flex items-center gap-2">{busy ? <Loader2 size={18} className="animate-spin" /> : notes ? <FileText size={18} /> : <Users size={18} />} Start a meeting</span>
        <span className="text-[12px] font-medium text-[#6B6F76]">{notes ? 'Transcript + assistant' : 'No transcript'}</span>
      </button>
    </div>
  );
}

const SNOOZE_KEY = 'cue:snoozed';
function loadSnoozed(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(SNOOZE_KEY) ?? '{}') as Record<string, number>; } catch { return {}; }
}

/**
 * Needs you: a short priority list (Linear priority inbox). Arrow keys or
 * J/K move between items, Enter acts, and each item can be snoozed until
 * tomorrow morning on this device.
 */
export function NeedsYou({ needs, onReview }: { needs: Need[]; onReview: (takeId: string, title: string) => void }) {
  const [snoozed, setSnoozed] = useState<Record<string, number>>({});
  useEffect(() => { setSnoozed(loadSnoozed()); }, []);
  const visible = needs.filter((n) => !(snoozed[n.key] > Date.now()));
  // "Every take is safe" only when it is true: a snoozed unfinished upload or failed track still is not.
  const unsafe = needs.some((n) => /^(p|u|e)-/.test(n.key));
  const snooze = (key: string) => {
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0);
    const next = { ...snoozed, [key]: t.getTime() };
    setSnoozed(next);
    try { localStorage.setItem(SNOOZE_KEY, JSON.stringify(next)); } catch { /* not persisted */ }
  };
  const move = (e: React.KeyboardEvent<HTMLUListElement>) => {
    const keys = ['ArrowDown', 'ArrowUp', 'j', 'k'];
    if (!keys.includes(e.key)) return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-need]'));
    const i = items.indexOf(document.activeElement as HTMLElement);
    const dir = e.key === 'ArrowDown' || e.key === 'j' ? 1 : -1;
    const next = items[Math.min(items.length - 1, Math.max(0, i + dir))];
    if (next) { e.preventDefault(); next.focus(); }
  };
  const row = `flex w-full items-center gap-3 rounded-[14px] border-[1.5px] border-black bg-white p-3 pr-11 text-left hover:bg-[#F6F7F8] ${FOCUS}`;
  return (
    <section aria-labelledby="needs-title">
      <h2 id="needs-title" className="text-[17px] font-semibold">Needs you <span className="font-normal text-[#6B6F76]">{visible.length || ''}</span></h2>
      {visible.length ? (
        <ul className="mt-3 space-y-2" onKeyDown={move}>
          {visible.slice(0, 5).map((n) => {
            const dot = <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${n.tone === 'red' ? 'bg-[#FF3B1F]' : n.tone === 'lime' ? 'border-2 border-black bg-[#C7F000]' : 'bg-[#9AA0A8]'}`} />;
            const body = <><span className="min-w-0 flex-1 text-[14px] leading-snug">{n.text}</span><span className="shrink-0 text-[14px] font-semibold">{n.action}</span></>;
            return (
              <li key={n.key} className="relative">
                {n.review ? (
                  <button type="button" data-need onClick={() => onReview(n.review!.takeId, n.review!.title)} className={row}>{dot}{body}</button>
                ) : (
                  <Link href={n.href} data-need className={row}>{dot}{body}</Link>
                )}
                <button type="button" onClick={() => snooze(n.key)} aria-label={`Snooze until tomorrow: ${n.text}`} title="Snooze until tomorrow" className={`absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-[#6B6F76] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`}>
                  <Clock size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-3 rounded-[14px] bg-[#F6F7F8] p-3 text-[14px] text-[#4A4E55]">{unsafe ? 'Nothing is waiting on you right now.' : 'Nothing is waiting on you. Every take is safe.'}</p>}
    </section>
  );
}

/**
 * In the studio (Discord voice-channel pattern): who is inside each of your
 * sessions right now, with their camera and mic state and one click to join
 * them. Read from the call server itself, so it never shows ghosts.
 */
export function Crew({ name, picture, present }: { name?: string; picture?: string; present: Present[] }) {
  const bySession = new Map<string, Present[]>();
  present.forEach((p) => bySession.set(p.sessionId, [...(bySession.get(p.sessionId) ?? []), p]));
  return (
    <section aria-labelledby="crew-title" aria-live="polite">
      <h2 id="crew-title" className="text-[17px] font-semibold">In the studio <span className="font-normal text-[#6B6F76]">{present.length || ''}</span></h2>
      {bySession.size ? (
        <ul className="mt-3 space-y-2">
          {[...bySession.entries()].map(([sid, list]) => (
            <li key={sid} className="rounded-[14px] border-2 border-black bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[14px] font-semibold">{list[0].sessionName}</span>
                <Link href={`/studio/${sid}`} className={BTN_PRIMARY_SM}>Join</Link>
              </div>
              <ul className="mt-2 space-y-1.5">
                {list.map((p) => (
                  <li key={p.name + (p.since ?? '')} className="flex items-center gap-2 text-[14px]">
                    <span className="relative"><Avatar name={p.name} size="sm" /><span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-[#C7F000]" /></span>
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="flex gap-1 text-[#6B6F76]" aria-label={`${p.camera ? 'Camera on' : 'Camera off'}, ${p.mic ? 'mic on' : 'mic off'}`}>
                      {p.camera ? <Video size={14} /> : <VideoOff size={14} />}{p.mic ? <Mic size={14} /> : <MicOff size={14} className="text-[#C42A14]" />}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-3 flex items-center gap-3 rounded-[14px] bg-[#F6F7F8] p-3">
          <Avatar name={name || 'You'} src={picture} size="sm" />
          <span className="min-w-0 flex-1 text-[14px] text-[#4A4E55]">Nobody is in a session right now.</span>
        </div>
      )}
    </section>
  );
}

/**
 * The show's picture: its own cover, else its latest take's poster (YouTube's
 * playlist and Riverside's studio cards show the newest episode's frame
 * rather than an empty box).
 */
export function showPicture(s: Pick<Show, 'thumbnail' | 'recordings'>): string | null {
  if (s.thumbnail) return s.thumbnail;
  const latest = [...(s.recordings ?? [])].filter((r) => r.poster).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  return latest?.poster ?? null;
}

/** Shows: the programmes you make, with their latest frame, and a tidy-up for shows that never got a take. */
export function Shows({ shows, onCleanup }: { shows: Show[]; onCleanup: (ids: string[]) => Promise<void> }) {
  const empty = shows.filter((s) => s.recordingCount === 0);
  const [confirm, setConfirm] = useState(false);
  const [working, setWorking] = useState(false);
  const list = shows.filter((s) => s.recordingCount > 0);
  return (
    <section aria-labelledby="shows-title">
      <div className="flex items-center justify-between">
        <h2 id="shows-title" className="text-[17px] font-semibold">Shows <span className="font-normal text-[#6B6F76]">{list.length}</span></h2>
        <Link href="/dashboard/library" className={`flex items-center gap-0.5 rounded text-[14px] font-medium ${FOCUS}`}>All <ChevronRight size={15} /></Link>
      </div>
      <ul className="mt-3 space-y-1">
        {list.slice(0, 5).map((s) => {
          const pic = showPicture(s);
          return (
          <li key={s.id}>
            <Link href={`/dashboard/library?show=${s.id}`} className={`flex items-center gap-3 rounded-[12px] p-1.5 hover:bg-[#F6F7F8] ${FOCUS}`}>
              <span className="relative aspect-video w-[56px] shrink-0 overflow-hidden rounded-[8px] bg-[#E3E5E8]" data-testid="show-picture">
                {pic && <Image src={pic.startsWith('http') ? pic : `${API_BASE_URL}${pic}`} alt="" fill sizes="56px" unoptimized className="object-cover" />}
              </span>
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{s.name}</span>
              <span className="text-[13px] tabular-nums text-[#6B6F76]">{s.recordingCount}</span>
            </Link>
          </li>
          );
        })}
      </ul>
      {empty.length > 0 && (
        <div className="mt-3 rounded-[14px] bg-[#F6F7F8] p-3 text-[14px]">
          {confirm ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex-1">Delete {empty.length} show{empty.length === 1 ? '' : 's'} with no takes? This can&apos;t be undone.</span>
              <button type="button" onClick={() => setConfirm(false)} className={BTN_SECONDARY}>Keep</button>
              <button type="button" disabled={working} onClick={async () => { setWorking(true); await onCleanup(empty.map((s) => s.id)); setWorking(false); setConfirm(false); }} className={`flex items-center gap-1.5 rounded-full bg-black px-3 py-1 font-medium text-white disabled:opacity-60 ${FOCUS}`}>
                {working ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} Delete
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirm(true)} className={`w-full rounded text-left text-[#4A4E55] hover:text-black ${FOCUS}`}>
              {empty.length} empty show{empty.length === 1 ? '' : 's'} with no takes. <span className="font-medium text-black underline underline-offset-4">Clean up</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
