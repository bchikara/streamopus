'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Award, ExternalLink } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui';
import { CalendarButtons, EventShell, Notice } from './EventShell';
import { apiUrl, loadWatch, setSubscribed, type WatchView } from './api';
import { publicPdfUrl } from './certApi';
import { usePageVisible, useWatchBeat, useWatchPresence } from './useWatchBeat';
import { AudienceLive } from './audience/AudienceLive';

/**
 * A registrant's own watch page (YouTube premieres and StreamYard On-Air:
 * one address that is a countdown before, the player while live, the replay
 * after). The page changes in place as the show moves along, checking every
 * 30 seconds; nothing blocks. The replay plays from Cue's storage through a
 * short signed link. Unsubscribe is one button here (?unsubscribe=1 from the
 * email), with undo, never a GET that unsubscribes on a link preview.
 * With attendance certificates on, the page sends a heartbeat every 30 s
 * while the live show is in front or the replay plays (useWatchBeat), and
 * shows the certificate once it is issued.
 */

function useCountdown(start: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const left = Math.max(0, start - now);
  const d = Math.floor(left / 86400000); const h = Math.floor(left / 3600000) % 24; const m = Math.floor(left / 60000) % 60; const s = Math.floor(left / 1000) % 60;
  if (left === 0) return 'Starting any moment';
  return d ? `Starts in ${d} d ${h} h` : h ? `Starts in ${h} h ${m} min` : `Starts in ${m} min ${String(s).padStart(2, '0')} s`;
}

function Upcoming({ w }: { w: WatchView }) {
  const countdown = useCountdown(w.start);
  return (
    <section className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6">
      <p className="font-tape-display text-[28px] font-medium tabular-nums" aria-live="off">{countdown}</p>
      <p className="text-[16px] text-[#4A4E55]">You are registered, {w.name}. Come back to this page when it starts; it turns into the live show by itself.</p>
      <CalendarButtons calendar={w.calendar} />
    </section>
  );
}

function Live({ w, token }: { w: WatchView; token: string }) {
  const v = w.live;
  const visible = usePageVisible();
  useWatchBeat(token, w.certificates ? 'live' : null, visible);
  useWatchPresence(token, visible);
  if (v?.embedUrl) {
    return (
      <section aria-label="Live now" className="space-y-3">
        <p className="flex items-center gap-2 text-[15px] font-semibold"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#FF3B1F]" /> Live now</p>
        <div className="aspect-video overflow-hidden rounded-[16px] border-2 border-black bg-black">
          <iframe src={v.embedUrl} title={w.title} className="h-full w-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        </div>
        {v.linkUrl && <a href={v.linkUrl} target="_blank" rel="noreferrer" className={BTN_SECONDARY}><ExternalLink size={15} /> Watch on {v.platform}</a>}
      </section>
    );
  }
  return (
    <section className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6">
      <p className="flex items-center gap-2 text-[15px] font-semibold"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#FF3B1F]" /> Live now</p>
      {v?.linkUrl
        ? <a href={v.linkUrl} target="_blank" rel="noreferrer" className={BTN_PRIMARY}><ExternalLink size={16} /> Watch on {v.platform}</a>
        : <p className="text-[16px] text-[#4A4E55]">{v ? `The show is live on ${v.platform}. Find it on ${w.host}'s channel there.` : `${w.host} is live now. The watch link appears here as soon as the host adds it.`}</p>}
    </section>
  );
}

function Replay({ w, token }: { w: WatchView; token: string }) {
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  useWatchBeat(token, w.certificates ? 'replay' : null, playing);
  const expires = w.replay?.expiresAt ? new Date(w.replay.expiresAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : null;
  return (
    <section aria-label="Replay" className="space-y-3">
      <p className="text-[15px] font-semibold">Replay{expires ? ` · available until ${expires}` : ''}</p>
      <video controls playsInline preload="metadata" src={apiUrl(`/api/webinars/watch/${token}/replay`)} onError={() => setFailed(true)} onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onWaiting={() => setPlaying(false)} className="aspect-video w-full rounded-[16px] border-2 border-black bg-black" />
      {failed && <p role="status" className="text-[15px] text-[#4A4E55]">The replay did not load. Refresh the page to try again.</p>}
    </section>
  );
}

function Body({ w, token, onRefresh }: { w: WatchView; token: string; onRefresh: () => void }) {
  switch (w.state) {
    case 'upcoming': return <Upcoming w={w} />;
    case 'live': return w.audience?.on
      ? <AudienceLive token={token} title={w.title} name={w.name} certificates={w.certificates} onRefresh={onRefresh} />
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
      <a href={publicPdfUrl(code)} target="_blank" rel="noreferrer" className={BTN_PRIMARY}>Download PDF</a>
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
  if (!w) return <EventShell>{error && <LoadFailed error={error} what="your watch page" onRetry={retry} missing="This watch link does not work. Use the latest email about this event." />}</EventShell>;
  return (
    <EventShell brand={w.brand} host={w.host} title={w.title} start={w.start} end={w.end}>
      <Body w={w} token={token} onRefresh={retry} />
      {w.certificate && <CertificateCard code={w.certificate} />}
      {w.description && <p className="mt-6 whitespace-pre-line text-[16px] leading-relaxed text-[#2B2E33]">{w.description}</p>}
      <Subscription token={token} initial={w.unsubscribed} ask={askUnsubscribe || w.unsubscribed} />
    </EventShell>
  );
}
