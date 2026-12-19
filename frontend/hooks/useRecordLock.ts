'use client';

import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { api } from '@/lib/api';

/**
 * Why this person's Record button is off before they press it, or null
 * (tracker web-recording-policy). A webinar set to "Only the host records"
 * turns a producer's Record off in advance with a tooltip, the way Zoom and
 * Meet grey out Record for people without the host's permission, instead of
 * a refusal line after the press. Read from GET /api/sessions/:id/recording-mode
 * (`hostOnly`), followed live through the studio's `recording-policy` push
 * when the host changes it, and set by a `recording-blocked` refusal in case
 * a change was missed. The server still refuses the take either way.
 */

export const HOST_ONLY_TOOLTIP = 'Only the host can record this show. The host set this for the webinar.';

export function useRecordLock(sessionId: string, role: 'host' | 'producer' | 'guest', socket: Socket | null): string | null {
  const [hostOnly, setHostOnly] = useState(false);
  useEffect(() => {
    if (role !== 'producer' || !sessionId) return;
    let live = true;
    void api.get<{ hostOnly?: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/recording-mode`).then((r) => {
      if (live && r.success) setHostOnly((r as unknown as { hostOnly?: boolean }).hostOnly === true);
    });
    return () => { live = false; };
  }, [sessionId, role]);
  useEffect(() => {
    if (!socket || role !== 'producer') return;
    const onPolicy = (d: { sessionId?: string; hostOnly?: boolean }) => { if (d.sessionId === sessionId) setHostOnly(d.hostOnly === true); };
    // A read-only refusal (code 'read-only', the trial ended) is said by useConsentGate with "Choose a plan"; it is not a host-only lock.
    const onBlocked = (d: { message?: string; code?: string }) => { if (d.code !== 'read-only' && d.message?.startsWith('Only the host can record')) setHostOnly(true); };
    socket.on('recording-policy', onPolicy);
    socket.on('recording-blocked', onBlocked);
    return () => { socket.off('recording-policy', onPolicy); socket.off('recording-blocked', onBlocked); };
  }, [socket, role, sessionId]);
  return role === 'producer' && hostOnly ? HOST_ONLY_TOOLTIP : null;
}
