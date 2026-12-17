'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Award, ExternalLink, Maximize } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_SECONDARY, FOCUS_DARK } from '../ui';
import { BRAND_BUTTON, CalendarButtons, EventShell, Notice } from './EventShell';
import { apiUrl, loadWatch, setSubscribed, type WatchView } from './api';
import { publicPdfUrl } from './certApi';
import { usePageVisible, useWatchBeat, useWatchPresence } from './useWatchBeat';
import { AudienceLive } from './audience/AudienceLive';
import { StartingSoon } from './waiting/StartingSoon';
import { Watermark } from './Watermark';
import { useReplayCaptions } from './useReplayCaptions';
import { useCountdown, usePassed } from './waiting/useCountdown';
import { SupportRow } from '../money/SupportRow';

/**
 * A registrant's own watch page (YouTube premieres and StreamYard On-Air:
 * one address that is a countdown before, the player while live, the replay
 * after). The page changes in place as the show moves along, checking every
 * 30 seconds; nothing blocks. The replay plays from Cue's storage through a
 * short signed link. Unsubscribe is one button here (?unsubscribe=1 from the
 * email), with undo, never a GET that unsubscribes on a link preview.
 * The page sends a heartbeat every 30 s while the live show is in front or
 * the replay plays (useWatchBeat): it counts watch time for certificates and
 * the host's attendee analytics (said under the page), and shows the
 * certificate once it is issued. From a set time before the start
 * (Webinar.waitingRoom) the countdown becomes the waiting room: the
 * starting-soon scene with the host's music and, on Cue's own player, the
 * audience chat that carries on into the show.
 */

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function Upcoming({ w, onOpen }: { w: WatchView; onOpen: () => void }) {
  const countdown = useCountdown(w.start);
  const opensAt = w.waiting?.opensAt ?? w.start;
  const opened = usePassed(opensAt);
  // The waiting room opened while the page was open: read the page again (chat and music turn on).
  const asked = useRef(false);
  useEffect(() => { if (opened && !asked.current) { asked.current = true; onOpen(); } }, [opened, onOpen]);
  const extras = [w.waiting?.music.kind !== 'none' ? 'music' : '', w.audience?.on && w.audience.chat && w.waiting?.chat ? 'chat' : ''].filter(Boolean).join(' and ');
  return (
    <section className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6">
      <p className="font-tape-display text-[28px] font-medium tabular-nums" aria-live="off">{countdown}</p>
      <p className="text-[16px] text-[#4A4E55]">You are registered, {w.name}. Come back to this page when it starts; it turns into the live show by itself.</p>
      {w.waiting && <p className="text-[15px] text-[#4A4E55]">The waiting room opens at {clock(opensAt)}{extras ? ` with ${extras}` : ''}.</p>}
      <CalendarButtons calendar={w.calendar} />
    </section>
  );
}

/** Before the show inside the waiting room, and while live on Cue's own player: one layout, so chat carries on. */
function AudienceRoom({ w, token, onRefresh, phase }: { w: WatchView; token: string; onRefresh: () => void; phase: 'waiting' | 'live' }) {
  const music = w.waiting?.music ?? { kind: 'none' as const, bed: 'calm' as const, volume: 0 };
  const closed = w.audience?.chat && !w.chatOpen ? (w.waiting?.chat ? `Chat opens at ${clock(w.waiting.opensAt)}.` : 'Chat opens when the show starts.') : undefined;
  return (
    <AudienceLive token={token} title={w.title} name={w.name} onRefresh={onRefresh}
      phase={phase} chatClosed={closed} watermark={w.watermark} scene={{ host: w.host, start: w.start, accent: w.brand.accent, music }} />
  );
}

function Live({ w, token }: { w: WatchView; token: string }) {
  const v = w.live;
  const visible = usePageVisible();
  // Watch time for certificates and the host's attendee analytics.
  useWatchBeat(token, 'live', visible);
  useWatchPresence(token, visible);
  if (v?.embedUrl) {
    return (
      <section aria-label="Live now" className="space-y-3">
        <p className="flex items-center gap-2 text-[15px] font-semibold"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#FF3B1F]" /> Live now</p>
        <div className="relative aspect-video overflow-hidden rounded-[16px] border-2 border-black bg-black">
          {/* With the watermark on, the embed stays in the page: its own full screen would leave the watermark behind. */}
          <iframe src={v.embedUrl} title={w.title} className="h-full w-full" allow={w.watermark ? 'autoplay; encrypted-media' : 'autoplay; encrypted-media; picture-in-picture; fullscreen'} allowFullScreen={!w.watermark} referrerPolicy="strict-origin-when-cross-origin" />
          <Watermark text={w.watermark} />
        </div>
        {v.linkUrl && <a href={v.linkUrl} target="_blank" rel="noreferrer" className={BTN_SECONDARY}><ExternalLink size={15} /> Watch on {v.platform}</a>}
      </section>
    );
  }
  return (
    <section className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6">
      <p className="flex items-center gap-2 text-[15px] font-semibold"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#FF3B1F]" /> Live now</p>
      {v?.linkUrl
        ? <a href={v.linkUrl} target="_blank" rel="noreferrer" className={BRAND_BUTTON}><ExternalLink size={16} /> Watch on {v.platform}</a>
        : <p className="text-[16px] text-[#4A4E55]">{v ? `The show is live on ${v.platform}. Find it on ${w.host}'s channel there.` : `${w.host} is live now. The watch link appears here as soon as the host adds it.`}</p>}
    </section>
  );
}

/**
 * The replay's frame. With the watermark on, the video's own full screen and
 * picture-in-picture are off (they would show the picture without it) and full
 * screen is offered on the frame instead, watermark included.
 */
function ReplayFrame({ watermark, children }: { watermark?: string | null; children: ReactNode }) {
  const frame = useRef<HTMLDivElement | null>(null);
  return (
    <div ref={frame} className="relative overflow-hidden rounded-[16px] border-2 border-black bg-black">
      {children}
      <Watermark text={watermark} />
      {watermark && (
        <button type="button" onClick={() => void frame.current?.requestFullscreen?.().catch(() => undefined)} aria-label="Full screen"
          className={`absolute right-3 top-3 z-20 grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-black bg-white text-black ${FOCUS_DARK}`}>
          <Maximize size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function Replay({ w, token }: { w: WatchView; token: string }) {
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  useWatchBeat(token, 'replay', playing);
  const captions = useReplayCaptions(token);
  const expires = w.replay?.expiresAt ? new Date(w.replay.expiresAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : null;
  return (
    <section aria-label="Replay" className="space-y-3">
      <p className="text-[15px] font-semibold">Replay{expires ? ` · available until ${expires}` : ''}</p>
      <ReplayFrame watermark={w.watermark}>
        <video controls playsInline preload="metadata" src={apiUrl(`/api/webinars/watch/${token}/replay`)} onError={() => setFailed(true)} onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onWaiting={() => setPlaying(false)}
          {...(w.watermark ? { controlsList: 'nofullscreen nodownload', disablePictureInPicture: true } : {})} className="aspect-video w-full bg-black">
          {/* Captions on by default when the replay has them (WCAG 1.2.2); the player's CC button turns them off. */}
          {captions && <track kind="captions" src={captions} label="Captions" default />}
        </video>
      </ReplayFrame>
      {failed && <p role="status" className="text-[15px] text-[#4A4E55]">The replay did not load. Refresh the page to try again.</p>}
    </section>
  );
}

function Body({ w, token, onRefresh }: { w: WatchView; token: string; onRefresh: () => void }) {
  switch (w.state) {
    case 'upcoming':
      if (!w.waiting?.open) return <Upcoming w={w} onOpen={onRefresh} />;
      return w.audience?.on
        ? <AudienceRoom w={w} token={token} onRefresh={onRefresh} phase="waiting" />
        : <StartingSoon token={token} title={w.title} host={w.host} start={w.start} accent={w.brand.accent} music={w.waiting.music} />;
    case 'live': return w.audience?.on
      ? <AudienceRoom w={w} token={token} onRefresh={onRefresh} phase="live" />
      : <Live w={w} token={token} />;
    case 'replay': return <Replay w={w} token={token} />;
    case 'expired': return <Notice title="The replay has ended" body="The host made the replay available for a limited time, and that time is over." />;
    case 'cancelled': return <Notice title="This event was cancelled" />;
    default: return <Notice title="The show has ended" body="Thanks for registering. If the host shares a replay, we will email you when it is ready." />;
  }
}

function CertificateCard({ code }: { code: string }) {
  return (
    <section aria-label="Your certificate" className="mt-6 flex flex-wrap items-center gap-3 rounded-[20px] border-[1.5px] border-black bg-white p-5">
      <Award size={22} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[16px] font-semibold">Your certificate of attendance</p>
        <p className="font-mono text-[13px] text-[#4A4E55]">{code}</p>
      </div>
      <a href={publicPdfUrl(code)} target="_blank" rel="noreferrer" className={BRAND_BUTTON}>Download PDF</a>
      <Link href={`/certificate/${code}`} className={BTN_SECONDARY}>Verification page</Link>
    </section>
  );
}

function Subscription({ token, initial, ask }: { token: string; initial: boolean; ask: boolean }) {
  const [subscribed, setSubscribedState] = useState(!initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const change = async (on: boolean) => {
    setBusy(true); setFailed(false);
    const ok = await setSubscribed(token, on).catch(() => false);
    if (ok) setSubscribedState(on); else setFailed(true);
    setBusy(false);
  };
  if (!ask && subscribed) return null;
  return (
    <section aria-live="polite" className="mt-8 rounded-[20px] bg-[#F6F7F8] p-5">
      {subscribed
        ? <><p className="text-[15px]">Stop the reminder, live and replay emails for this event? Your watch link keeps working.</p><button type="button" disabled={busy} onClick={() => void change(false)} className={`mt-3 ${BTN_SECONDARY}`}>Stop emails for this event</button></>
        : <><p className="text-[15px]">You will not get more emails about this event.</p><button type="button" disabled={busy} onClick={() => void change(true)} className={`mt-3 ${BTN_SECONDARY}`}>Undo</button></>}
      {failed && <p role="status" className="mt-2 text-[14px] text-[#4A4E55]">That did not go through. Try again.</p>}
    </section>
  );
}

export function WatchPage({ token, askUnsubscribe }: { token: string; askUnsubscribe: boolean }) {
  const { data: w, error, loading, retry } = useApiData<WatchView>(`watch:${token}`, () => loadWatch(token), { pollMs: 30_000 });
  if (loading) return <EventShell><div aria-busy className="h-64 animate-pulse rounded-[20px] bg-[#F6F7F8]" /></EventShell>;
  if (!w) return <EventShell>{error && <LoadFailed error={error} what="your watch page" onRetry={retry} missing={error.status === 410 ? 'This content is no longer available.' : 'This watch link does not work. Use the latest email about this event.'} />}</EventShell>;
  return (
    <EventShell brand={w.brand} theme={w.theme} host={w.host} title={w.title} start={w.start} end={w.end} report={{ kind: 'webinar', token }} badge={w.badge} whiteLabel={w.whiteLabel}>
      <Body w={w} token={token} onRefresh={retry} />
      {(w.state === 'live' || w.state === 'replay' || w.state === 'upcoming') && <SupportRow link={w.money} host={w.host} source={{ watch: token }} />}
      {w.certificate && <CertificateCard code={w.certificate} />}
      {w.description && <p className="mt-6 whitespace-pre-line text-[16px] leading-relaxed text-[#2B2E33]">{w.description}</p>}
      <Subscription token={token} initial={w.unsubscribed} ask={askUnsubscribe || w.unsubscribed} />
      <p className="mt-6 text-[13px] text-[#4A4E55]">{w.host} sees when you watched, for how long, and what you posted in chat, questions and polls.</p>
    </EventShell>
  );
}
