'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Play } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { loadEmbed, makeEmbedViewer, type EmbedView } from '@/lib/growth/api';
import { tapeFontVars } from '../fonts';
import { MadeWithCue } from '../growth/MadeWithCue';
import { WhiteLabelHead } from '../whiteLabel/WhiteLabelHead';
import { BTN_PRIMARY, FOCUS_DARK } from '../ui';
import { timeRange } from '../webinar/api';
import { EmbedWatch, type EmbedOpts } from './EmbedWatch';
import { SupportRow } from '../money/SupportRow';

/**
 * The embeddable player (stream-embed-player-chat; YouTube's embed, StreamYard
 * On-Air and Restream's player with chat). One frame that is always the
 * player's size. A registration embed never plays: it shows the event and a
 * "Register to watch" button that opens the registration page in a new tab
 * (Livestorm's and Zoom's embedded registration links out the same way), so
 * an embed is never a way around registration or a ticket. A public embed
 * plays: the first play makes an embed viewer (a chat name, no email) kept in
 * this browser, then EmbedWatch plays live, the replay or the countdown.
 * Without autoplay a Play button comes first, as on YouTube.
 */

const viewerKey = (embedId: string) => `cue.embed.${embedId}`;

function readViewer(embedId: string): { token: string; name: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(viewerKey(embedId)) ?? 'null') as { token?: unknown; name?: unknown } | null;
    return v && typeof v.token === 'string' && typeof v.name === 'string' ? { token: v.token, name: v.name } : null;
  } catch { return null; }
}
function keepViewer(embedId: string, v: { token: string; name: string } | null): void {
  try { if (v) localStorage.setItem(viewerKey(embedId), JSON.stringify(v)); else localStorage.removeItem(viewerKey(embedId)); } catch { /* storage blocked in this frame: a new viewer next time */ }
}

function Card({ e, children }: { e: EmbedView; children?: React.ReactNode }) {
  return (
    <div className="relative grid aspect-video max-h-[calc(100dvh-56px)] w-full place-items-center overflow-hidden rounded-[12px] border-2 border-black bg-[#0B0C0E] p-6 text-center text-white">
      <div aria-hidden className="absolute inset-x-0 top-0 h-1.5" style={{ background: e.accent }} />
      <div className="max-w-md space-y-3">
        <p className="text-[14px] text-white/70">{e.host} presents</p>
        <p className="font-tape-display text-[26px] font-medium leading-tight">{e.title}</p>
        <p className="text-[15px] text-white/80">{timeRange(e.start, e.end)}</p>
        {children}
      </div>
    </div>
  );
}

function Gated({ e }: { e: EmbedView }) {
  const over = e.state === 'ended' || e.state === 'expired' || e.state === 'cancelled';
  return (
    <Card e={e}>
      {over
        ? <p className="text-[15px] text-white/80">{e.state === 'cancelled' ? 'This event was cancelled.' : 'This event has happened.'}</p>
        : e.registerUrl && <a href={e.registerUrl} target="_blank" rel="noopener" data-testid="embed-register" className={`${BTN_PRIMARY} text-black ${FOCUS_DARK}`}><ExternalLink size={16} /> Register to watch</a>}
      <p className="text-[13px] text-white/60">Registered already? Open the watch link from your email.</p>
    </Card>
  );
}

export function EmbedPlayer({ embedId, opts }: { embedId: string; opts: EmbedOpts }) {
  const { data: e, error, retry } = useApiData<EmbedView>(`embed:${embedId}`, () => loadEmbed(embedId), { pollMs: 60_000 });
  const [viewer, setViewer] = useState<{ token: string; name: string } | null>(null);
  const [started, setStarted] = useState(opts.autoplay);
  const [note, setNote] = useState('');
  useEffect(() => { const v = readViewer(embedId); if (v) { setViewer(v); setStarted(true); } }, [embedId]);
  // One viewer per frame: the Play click and the autoplay effect may both ask.
  const making = useRef(false);
  const start = useCallback(async () => {
    setStarted(true); setNote('');
    if (viewer || making.current) return;
    making.current = true;
    const made = await makeEmbedViewer(embedId).catch(() => 'Could not start the player. Try again.');
    making.current = false;
    if (typeof made === 'string') { setNote(made); setStarted(false); return; }
    keepViewer(embedId, made);
    setViewer(made);
  }, [embedId, viewer]);
  useEffect(() => { if (e?.plays && started && !viewer) void start(); }, [e?.plays, started, viewer, start]);
  const lost = useCallback(() => { keepViewer(embedId, null); setViewer(null); setStarted(false); retry(); }, [embedId, retry]);

  let body: React.ReactNode;
  if (!e) body = error ? <div className="grid aspect-video place-items-center rounded-[12px] border-2 border-black bg-[#0B0C0E] text-white"><p>This player is not available.</p></div> : <div aria-busy className="aspect-video animate-pulse rounded-[12px] bg-[#0B0C0E]" />;
  else if (!e.plays) body = <Gated e={e} />;
  else if (!started || !viewer) {
    body = (
      <Card e={e}>
        <button type="button" onClick={() => void start()} aria-label="Play" data-testid="embed-play" className={`mx-auto grid h-16 w-16 place-items-center rounded-full border-2 border-black bg-[#C7F000] text-black shadow-[0_4px_0_0_#000] ${FOCUS_DARK}`}><Play size={26} fill="currentColor" /></button>
        {note && <p role="status" className="text-[14px]">{note}</p>}
      </Card>
    );
  } else {
    body = <EmbedWatch embedId={embedId} token={viewer.token} name={viewer.name} opts={opts} onLost={lost}
      onName={(name) => { const v = { token: viewer.token, name }; keepViewer(embedId, v); setViewer(v); }} />;
  }
  return (
    <div className={`${tapeFontVars} flex min-h-dvh flex-col gap-2 bg-white p-2 font-tape text-black antialiased`}>
      <WhiteLabelHead look={e?.whiteLabel} title={e?.title} />
      <main className="min-h-0 flex-1">{body}</main>
      {(e?.badge.show || (e?.money && viewer)) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {e?.money && viewer ? <SupportRow link={e.money} host={e.host} source={{ watch: viewer.token, kind: 'embed' }} compact /> : <span />}
          {e?.badge.show && <MadeWithCue badge={e.badge} className="!py-0.5" />}
        </div>
      )}
    </div>
  );
}
