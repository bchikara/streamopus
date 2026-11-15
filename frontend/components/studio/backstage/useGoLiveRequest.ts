'use client';

import { useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { listSetups } from '@/components/tape/setups/api';

/**
 * Go live (home or a setup) opens the studio with ?setup=<id> and/or ?golive=1.
 * Reads both once and drops them from the address so a refresh does not
 * repeat them; asks to open the Go live dialog; and, once the stage state has
 * arrived, switches the session to the requested setup's first scene (host only).
 */
export function useGoLiveRequest({ socket, isHost, hostId, liveSetupId, sessionId, onOpenGoLive }: {
  socket: Socket | null | undefined; isHost: boolean; hostId: string; liveSetupId?: string; sessionId: string; onOpenGoLive: () => void;
}): string | null {
  const [requested, setRequested] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const setup = url.searchParams.get('setup');
    if (setup) setRequested(setup);
    if (url.searchParams.get('golive') === '1') onOpenGoLive();
    if (!setup && !url.searchParams.has('golive')) return;
    url.searchParams.delete('golive');
    url.searchParams.delete('setup');
    window.history.replaceState(window.history.state, '', url.pathname + url.search);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the address once on arrival
  }, []);

  const applied = useRef(false);
  useEffect(() => {
    if (!requested || applied.current || !socket || !isHost || !hostId) return;
    applied.current = true;
    if (liveSetupId === requested) return;
    void listSetups().then((list) => {
      const first = list?.find((x) => x.id === requested)?.scenes[0];
      if (first) socket.emit('scene:set', { sessionId, setupId: requested, sceneId: first.id });
    });
  }, [requested, socket, isHost, hostId, liveSetupId, sessionId]);

  return requested;
}
