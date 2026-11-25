'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, DIALOG } from '@/components/tape/ui';
import type { Socket } from 'socket.io-client';

import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { logger } from '@/lib/logger';

/**
 * What guests and producers see when the host drops out or the show ends
 * (backend services/hostPresence.ts). Pattern from Google Meet and Zoom: a
 * dropped host is a small notice that does not block anything (people keep
 * talking and recording), and only the end of the meeting takes over the
 * screen. The end screen keeps the tab useful while this person's recording
 * finishes uploading, instead of sending them away mid-upload.
 *
 * With a producer in the room the show goes on while the host is away (owner
 * decision 2026-11-24): no countdown, and once the host has been gone past
 * the grace period a producer may end the session for everyone.
 *
 * Also what the host does to you (socket/handlers/moderationHandlers.ts): a
 * mute turns your mic or camera off (only you can turn it back on) with a
 * short notice, and being removed ends the show for you the same way.
 */

type EndReason = 'host-left' | 'host-ended' | 'producer-ended' | 'removed';
/** `host-away` from the server: no countdown (`endsAt` null) while a producer covers. */
interface Away { endsAt: number | null; covered: boolean; canEndAt: number }

interface HostPresenceProps {
  socket: Socket | null;
  sessionId: string;
  /** Leaves the call (LiveKit and the studio room) once the show is over. */
  onLeave: () => void;
  isMicOn: boolean;
  isCameraOn: boolean;
  toggleMic: () => void;
  toggleCamera: () => void;
  notify: (message: string) => void;
  /** A producer: they keep running the show while the host reconnects, and recorded nothing themselves. */
  runsShow?: boolean;
}

/** Obeys the host's mute: off only, never on. */
function useHostMute(p: HostPresenceProps): void {
  const live = useRef(p);
  live.current = p;
  useEffect(() => {
    const { socket, sessionId } = live.current;
    if (!socket) return;
    const onMute = (e: { sessionId: string; kind: 'mic' | 'camera' }) => {
      const c = live.current;
      if (e.sessionId !== sessionId) return;
      if (e.kind === 'mic' && c.isMicOn) { c.toggleMic(); c.notify('The host muted your mic. Unmute when you are ready.'); }
      if (e.kind === 'camera' && c.isCameraOn) { c.toggleCamera(); c.notify('The host turned off your camera. Turn it back on when you are ready.'); }
    };
    socket.on('host-mute-request', onMute);
    return () => { socket.off('host-mute-request', onMute); };
  }, [p.socket, p.sessionId]);
}

/** null = this person recorded nothing, so there is nothing to report. */
function useUploadsPending(active: boolean): boolean | null {
  const [pending, setPending] = useState<boolean | null>(null);
  useEffect(() => {
    if (!active) return;
    const read = (s: { uploading: number; completed: number; failed: number }) => setPending(s.uploading > 0 ? true : s.completed + s.failed > 0 ? false : null);
    read(recordingOrchestrator.getStats());
    return recordingOrchestrator.onStatsChange(read);
  }, [active]);
  return pending;
}

function mmss(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function HostPresence(props: HostPresenceProps) {
  const { socket, sessionId, onLeave } = props;
  useHostMute(props);
  const [away, setAway] = useState<Away | null>(null);
  const [ended, setEnded] = useState<EndReason | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const uploading = useUploadsPending(ended !== null);

  useEffect(() => {
    if (!socket) return;
    const onAway = (e: { sessionId: string; endsAt: number | null; covered?: boolean; canEndAt?: number }) => {
      if (e.sessionId === sessionId) setAway({ endsAt: e.endsAt, covered: e.covered === true, canEndAt: e.canEndAt ?? Number.POSITIVE_INFINITY });
    };
    const back = (e: { sessionId: string }) => { if (e.sessionId === sessionId) setAway(null); };
    const over = (e: { sessionId: string; reason?: string }) => {
      if (e.sessionId !== sessionId) return;
      setAway(null);
      setEnded(e.reason === 'host-left' || e.reason === 'removed' || e.reason === 'producer-ended' ? e.reason : 'host-ended');
      // Finish this person's take first (the room already sent recording-stopped), then leave the call.
      recordingOrchestrator.stop()
        .catch((err) => logger.error('[HostPresence] stop before leaving failed', err as Error))
        .finally(onLeave);
    };
    const removed = (e: { sessionId: string }) => over({ sessionId: e.sessionId, reason: 'removed' });
    socket.on('host-away', onAway);
    socket.on('host-back', back);
    socket.on('session-ended', over);
    socket.on('removed-from-session', removed);
    return () => { socket.off('host-away', onAway); socket.off('host-back', back); socket.off('session-ended', over); socket.off('removed-from-session', removed); };
  }, [socket, sessionId, onLeave]);

  useEffect(() => {
    if (away === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [away]);

  if (ended) {
    return <EndScreen ended={ended} uploading={uploading} />;
  }

  if (away === null) return null;
  return <AwayNotice away={away} now={now} runsShow={props.runsShow === true} onEnd={() => socket?.emit('end-session', sessionId)} />;
}

/** Meet's "host lost connection" line: one calm pill under the top bar, nothing blocked. */
function AwayNotice({ away, now, runsShow, onEnd }: { away: Away; now: number; runsShow: boolean; onEnd: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const mayEnd = runsShow && away.covered && now >= away.canEndAt;
  const line = away.covered
    ? (runsShow ? 'The host is reconnecting. Recording and the stream go on, and you have the show.' : 'The host is reconnecting. The show goes on.')
    : 'The host is reconnecting.';
  return (
    <div role="status" data-testid="host-away" className="pointer-events-none fixed left-1/2 top-[4.25rem] z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] text-black shadow-[0_3px_0_0_#000]">
      <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#C7F000] ring-1 ring-black" aria-hidden="true" />
      <span className="font-medium">{line}</span>
      {away.endsAt !== null && <span className="text-[#4A4E55]">The show ends in {mmss(away.endsAt - now)} if they do not come back.</span>}
      {mayEnd && !confirming && <button type="button" onClick={() => setConfirming(true)} className="pointer-events-auto font-semibold underline">End for everyone</button>}
      {mayEnd && confirming && (
        <span className="pointer-events-auto flex items-center gap-2">
          <span className="text-[#4A4E55]">Stop recording and close the room?</span>
          <button type="button" onClick={onEnd} className="font-semibold text-[#C42A14] underline">End it</button>
          <button type="button" onClick={() => setConfirming(false)} className="underline">Keep going</button>
        </span>
      )}
    </div>
  );
}

/** The end of the show takes over the screen (Meet/Zoom), but stays until this person's own take has uploaded. */
function EndScreen({ ended, uploading }: { ended: EndReason; uploading: boolean | null }) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="show-ended-title" className="fixed inset-0 z-[100] flex items-center justify-center bg-white px-4 font-tape text-black">
      <div className={`w-full max-w-md p-8 text-center ${DIALOG}`}>
        <h1 id="show-ended-title" className="mb-2 font-tape-display text-[28px] font-medium leading-tight tracking-tight">{ended === 'removed' ? 'You were removed' : 'The show has ended'}</h1>
        <p className="mb-6 text-[15px] text-[#4A4E55]">
          {ended === 'removed' ? 'The host removed you from this session.' : ended === 'producer-ended' ? 'The host did not come back, so the producer ended the show and the recording was saved.' : ended === 'host-left' ? 'The host lost their connection and did not come back, so the show was ended and the recording saved.' : 'The host ended the show. Thanks for joining.'}
        </p>
        {uploading !== null && (
          <p role="status" className="mb-6 flex items-center justify-center gap-2 text-[14px] font-medium">
            {uploading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/15 border-t-black" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {uploading ? 'Your recording is still uploading. Keep this tab open until it finishes.' : 'Your recording is saved.'}
          </p>
        )}
        {uploading
          ? <button type="button" disabled className={BTN_SECONDARY}>Close</button>
          : <Link href="/dashboard" className={BTN_PRIMARY}>Close</Link>}
      </div>
    </div>
  );
}
