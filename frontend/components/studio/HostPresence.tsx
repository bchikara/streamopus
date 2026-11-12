'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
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
 */

type EndReason = 'host-left' | 'host-ended';

interface HostPresenceProps {
  socket: Socket | null;
  sessionId: string;
  /** Leaves the call (LiveKit and the studio room) once the show is over. */
  onLeave: () => void;
}

function useUploadsPending(active: boolean): boolean {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!active) return;
    setPending(recordingOrchestrator.hasPendingUploads());
    return recordingOrchestrator.onStatsChange((s) => setPending(s.uploading > 0));
  }, [active]);
  return pending;
}

function mmss(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function HostPresence({ socket, sessionId, onLeave }: HostPresenceProps) {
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
      setEnded(e.reason === 'host-left' ? 'host-left' : 'host-ended');
      // Finish this person's take first (the room already sent recording-stopped), then leave the call.
      recordingOrchestrator.stop()
        .catch((err) => logger.error('[HostPresence] stop before leaving failed', err as Error))
        .finally(onLeave);
    };
    socket.on('host-away', away);
    socket.on('host-back', back);
    socket.on('session-ended', over);
    return () => { socket.off('host-away', away); socket.off('host-back', back); socket.off('session-ended', over); };
  }, [socket, sessionId, onLeave]);

  useEffect(() => {
    if (awayUntil === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [awayUntil]);

  if (ended) {
    return (
      <div role="dialog" aria-modal="true" aria-labelledby="show-ended-title" className="fixed inset-0 z-[100] flex items-center justify-center bg-cue-bg/95 px-4 backdrop-blur-sm">
        <div className="w-full max-w-md rounded-cue-xl border border-white/[0.08] bg-cue-surface p-8 text-center shadow-cue-panel">
          <h1 id="show-ended-title" className="mb-2 font-display text-2xl font-medium tracking-tight text-cue-text">The show has ended</h1>
          <p className="mb-6 text-sm text-cue-muted">
            {ended === 'host-left' ? 'The host lost their connection and did not come back, so the show was ended and the recording saved.' : 'The host ended the show. Thanks for joining.'}
          </p>
          <p role="status" className={`mb-6 text-sm font-medium ${uploading ? 'text-cue-text' : 'text-cue-lime'}`}>
            {uploading ? 'Your recording is still uploading. Keep this tab open until it finishes.' : 'Your recording is saved.'}
          </p>
          <Link href="/" aria-disabled={uploading} onClick={(e) => { if (uploading) e.preventDefault(); }}
            className={`inline-flex rounded-full px-6 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${uploading ? 'cursor-not-allowed bg-white/10 text-cue-muted' : 'bg-cue-lime text-cue-bg hover:bg-cue-lime/90'}`}>
            Close
          </Link>
        </div>
      </div>
    );
  }

  if (awayUntil === null) return null;
  return (
    <div role="status" className="pointer-events-none fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-full border border-white/[0.08] bg-cue-surface/95 px-5 py-2.5 text-sm text-cue-text shadow-cue-panel backdrop-blur">
      <span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-cue-lime align-middle" aria-hidden="true" />
      The host is reconnecting. Everyone is still recording.
      <span className="ml-2 text-cue-muted">The show ends in {mmss(awayUntil - now)} if they do not come back.</span>
    </div>
  );
}
