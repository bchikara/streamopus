'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { Socket } from 'socket.io-client';

import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { logger } from '@/lib/logger';
import { BTN_PRIMARY } from '@/components/tape/ui';

/**
 * What guests and producers see when the host drops out or the show ends
 * (backend services/hostPresence.ts). Pattern from Google Meet and Zoom: a
 * dropped host is a small notice that does not block anything (people keep
 * talking and recording), and only the end of the meeting takes over the
 * screen. The end screen keeps the tab useful while this person's recording
 * finishes uploading, instead of sending them away mid-upload.
 *
 * Also what the host does to you (socket/handlers/moderationHandlers.ts): a
 * mute turns your mic or camera off (only you can turn it back on) with a
 * short notice, and being removed ends the show for you the same way.
 */

type EndReason = 'host-left' | 'host-ended' | 'removed';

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
  const [awayUntil, setAwayUntil] = useState<number | null>(null);
  const [ended, setEnded] = useState<EndReason | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const uploading = useUploadsPending(ended !== null);

  useEffect(() => {
    if (!socket) return;
    const away = (e: { sessionId: string; endsAt: number }) => { if (e.sessionId === sessionId) setAwayUntil(e.endsAt); };
    const back = (e: { sessionId: string }) => { if (e.sessionId === sessionId) setAwayUntil(null); };
    const over = (e: { sessionId: string; reason?: string }) => {
      if (e.sessionId !== sessionId) return;
      setAwayUntil(null);
      setEnded(e.reason === 'host-left' || e.reason === 'removed' ? e.reason : 'host-ended');
      // Finish this person's take first (the room already sent recording-stopped), then leave the call.
      recordingOrchestrator.stop()
        .catch((err) => logger.error('[HostPresence] stop before leaving failed', err as Error))
        .finally(onLeave);
    };
    const removed = (e: { sessionId: string }) => over({ sessionId: e.sessionId, reason: 'removed' });
    socket.on('host-away', away);
    socket.on('host-back', back);
    socket.on('session-ended', over);
    socket.on('removed-from-session', removed);
    return () => { socket.off('host-away', away); socket.off('host-back', back); socket.off('session-ended', over); socket.off('removed-from-session', removed); };
  }, [socket, sessionId, onLeave]);

  useEffect(() => {
    if (awayUntil === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [awayUntil]);

  if (ended) {
    return (
      <div role="dialog" aria-modal="true" aria-labelledby="show-ended-title" className="fixed inset-0 z-[100] flex items-center justify-center bg-white px-4">
        <div className="w-full max-w-md rounded-[24px] border-2 border-black bg-white p-8 text-center shadow-[0_6px_0_0_#000]">
          <h1 id="show-ended-title" className="mb-2 font-tape-display text-[26px] font-medium tracking-tight text-black">{ended === 'removed' ? 'You were removed' : 'The show has ended'}</h1>
          <p className="mb-6 text-[15px] text-[#4A4E55]">
            {ended === 'removed' ? 'The host removed you from this session.' : ended === 'host-left' ? 'The host lost their connection and did not come back, so the show was ended and the recording saved.' : 'The host ended the show. Thanks for joining.'}
          </p>
          {uploading !== null && (
            <p role="status" className="mb-6 text-[15px] font-medium text-black">
              {uploading ? 'Your recording is still uploading. Keep this tab open until it finishes.' : 'Your recording is saved.'}
            </p>
          )}
          <Link href="/" aria-disabled={uploading === true} onClick={(e) => { if (uploading) e.preventDefault(); }}
            className={`${BTN_PRIMARY} ${uploading ? 'pointer-events-none opacity-60' : ''}`}>
            Close
          </Link>
        </div>
      </div>
    );
  }

  if (awayUntil === null) return null;
  return (
    <div role="status" className="pointer-events-none fixed left-1/2 top-20 z-50 w-max max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-full border-2 border-black bg-white px-5 py-2.5 text-[14px] text-black shadow-[0_3px_0_0_#000]">
      <span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-[#C7F000] align-middle ring-1 ring-black" aria-hidden="true" />
      {props.runsShow ? 'The host is reconnecting. Recording goes on and you can keep running the show.' : 'The host is reconnecting. Everyone is still recording.'}
      <span className="ml-2 text-[#4A4E55]">The show ends in {mmss(awayUntil - now)} if they do not come back.</span>
    </div>
  );
}
