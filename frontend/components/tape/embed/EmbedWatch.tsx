'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { renameEmbedViewer } from '@/lib/growth/api';
import { apiUrl, loadWatch, type WatchView } from '../webinar/api';
import { AudienceStage } from '../webinar/audience/AudienceStage';
import { AudienceSide } from '../webinar/audience/AudienceSide';
import { useAudience } from '../webinar/audience/useAudience';
import { usePageVisible, useWatchBeat, useWatchPresence } from '../webinar/useWatchBeat';
import { useCountdown } from '../webinar/waiting/useCountdown';
import { BTN_PRIMARY, FOCUS, INPUT } from '../ui';
import { postEmbedEvent } from './postEvents';

/**
 * A public embed once the viewer has their embed-viewer link (EmbedPlayer):
 * the same watch routes and audience socket as a registrant's watch page, so
 * the live feed, chat and its moderation are the existing ones. Before the
 * show a countdown in the frame; live, Cue's HLS feed with chat beside it
 * (YouTube Live's embed with chat, StreamYard On-Air); after, the replay from
 * the start time asked for. Play, pause and ended go to the framing page.
 */

export interface EmbedOpts { autoplay: boolean; chat: boolean; start: number }

const FRAME = 'relative aspect-video max-h-[calc(100dvh-56px)] w-full overflow-hidden rounded-[12px] border-2 border-black bg-black';

function Slate({ title, line }: { title: string; line: string }) {
  return (
    <div className={`${FRAME} grid place-items-center p-6 text-center text-white`}>
      <div className="space-y-2"><p className="font-tape-display text-[22px] font-medium">{title}</p><p className="text-[15px] text-white/75">{line}</p></div>
    </div>
  );
}

function Upcoming({ w }: { w: WatchView }) {
  const left = useCountdown(w.start);
  return <Slate title={left} line={`${w.host} goes live here. This player starts by itself.`} />;
}

function ChatName({ embedId, token, name, onName }: { embedId: string; token: string; name: string; onName: (n: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const shown = await renameEmbedViewer(embedId, token, value).catch(() => null);
    if (shown) onName(shown);
    setEditing(false);
  };
  if (!editing) {
    return <p className="px-1 text-[13px] text-[#4A4E55]">Chatting as <span className="font-medium text-black">{name}</span> · <button type="button" onClick={() => { setValue(name); setEditing(true); }} className={`rounded underline underline-offset-2 ${FOCUS}`}>Change</button></p>;
  }
  return (
    <form onSubmit={(e) => void save(e)} className="flex gap-2">
      <input value={value} maxLength={40} onChange={(e) => setValue(e.target.value)} aria-label="Your name in chat" className={`${INPUT} !py-1.5`} autoFocus />
      <button type="submit" className={`${BTN_PRIMARY} !px-3 !py-1.5`}>Save</button>
    </form>
  );
}

/** Live on Cue's own feed, or (phase 'waiting') the waiting room: the countdown in the frame and the same chat beside it, as on the watch page. */
function Live({ w, token, embedId, opts, name, onName, onRefresh, phase }: { w: WatchView; token: string; embedId: string; opts: EmbedOpts; name: string; onName: (n: string) => void; onRefresh: () => void; phase: 'waiting' | 'live' }) {
  const a = useAudience(token, 'embed', onRefresh);
  const visible = usePageVisible();
  const live = phase === 'live';
  useWatchBeat(token, live ? 'live' : null, visible);
  useWatchPresence(token, live && visible);
  const chat = opts.chat && Boolean(w.audience?.chat);
  return (
    <div className={`grid gap-2 ${chat ? 'sm:h-full sm:grid-cols-[minmax(0,1fr)_300px]' : ''}`}>
      <div className="min-w-0 self-center">
        {live
          ? <AudienceStage title={w.title} connected={a.connected} watch={a.watch} unwatch={a.unwatch} onGone={onRefresh} onEvent={(e) => postEmbedEvent(embedId, e, { live: true })} />
          : <Upcoming w={w} />}
      </div>
      {chat && (
        <div className="flex min-h-[260px] flex-col gap-2 sm:min-h-0">
          <ChatName embedId={embedId} token={token} name={name} onName={onName} />
          <AudienceSide chat={a.chat} chatOn={a.chatOn} muted={a.me.muted} view={a.view} sendChat={a.sendChat} act={a.act}
            closed={w.audience?.chat && !w.chatOpen ? 'Chat opens when the show starts.' : undefined} />
        </div>
      )}
    </div>
  );
}

function Replay({ token, embedId, opts, title }: { token: string; embedId: string; opts: EmbedOpts; title: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  useWatchBeat(token, 'replay', playing);
  const at = () => ref.current?.currentTime ?? 0;
  const src = `${apiUrl(`/api/webinars/watch/${encodeURIComponent(token)}/replay`)}${opts.start > 0 ? `#t=${opts.start}` : ''}`;
  return (
    <div className={FRAME}>
      <video ref={ref} controls playsInline preload="metadata" autoPlay={opts.autoplay} muted={opts.autoplay} src={src} aria-label={`${title} replay`}
        onPlay={() => { setPlaying(true); postEmbedEvent(embedId, 'play', { currentTime: at() }); }}
        onPause={() => { setPlaying(false); postEmbedEvent(embedId, 'pause', { currentTime: at() }); }}
        onEnded={() => { setPlaying(false); postEmbedEvent(embedId, 'ended', { currentTime: at() }); }}
        className="h-full w-full bg-black object-contain" />
    </div>
  );
}

function OnPlatform({ w }: { w: WatchView }) {
  const v = w.live;
  if (v?.embedUrl) return <div className={FRAME}><iframe src={v.embedUrl} title={w.title} className="h-full w-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" /></div>;
  return (
    <div className={`${FRAME} grid place-items-center p-6 text-center text-white`}>
      {v?.linkUrl
        ? <a href={v.linkUrl} target="_blank" rel="noreferrer" className={`${BTN_PRIMARY} text-black`}><ExternalLink size={16} /> Watch on {v.platform}</a>
        : <p className="text-[16px]">{w.host} is live now.</p>}
    </div>
  );
}

export function EmbedWatch({ embedId, token, name, opts, onName, onLost }: { embedId: string; token: string; name: string; opts: EmbedOpts; onName: (n: string) => void; onLost: () => void }) {
  const { data: w, error, retry } = useApiData<WatchView>(`embed-watch:${token}`, () => loadWatch(token), { pollMs: 30_000 });
  const lost = useRef(onLost);
  lost.current = onLost;
  // The host turned the public embed off (or back to registration): the viewer link stops working; start over.
  useEffect(() => { if (error && !w) lost.current(); }, [error, w]);
  useEffect(() => { postEmbedEvent(embedId, 'ready'); }, [embedId]);
  if (!w) return <div aria-busy className={`${FRAME} animate-pulse`} />;
  switch (w.state) {
    case 'upcoming': return w.audience?.on && w.waiting?.open ? <Live w={w} token={token} embedId={embedId} opts={opts} name={name} onName={onName} onRefresh={retry} phase="waiting" /> : <Upcoming w={w} />;
    case 'live': return w.audience?.on ? <Live w={w} token={token} embedId={embedId} opts={opts} name={name} onName={onName} onRefresh={retry} phase="live" /> : <OnPlatform w={w} />;
    case 'replay': return <Replay token={token} embedId={embedId} opts={opts} title={w.title} />;
    case 'cancelled': return <Slate title="This event was cancelled" line="There is nothing to watch." />;
    case 'expired': return <Slate title="The replay has ended" line="It was available for a limited time." />;
    default: return <Slate title="The show has ended" line="If the host shares a replay, it plays here." />;
  }
}
