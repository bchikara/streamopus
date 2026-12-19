'use client';

import { useEffect, useState } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useStudioActions } from '@/contexts/studioStores';
import { useMyUpload } from '@/lib/recording/uploadProgressStore';
import { uploadInFlight } from '@/lib/recording/uploadProgress';
import { roleNotice, type CrewRole } from '@/lib/studio/roleMenu';
import { markRoleReload } from '@/lib/studio/roleReload';
import { logger } from '@/lib/logger';
import type { StudioRole } from '@/types/studio';

/**
 * The host changed this person's seat (backend services/roleChange.ts). The
 * server already changed their LiveKit grant and took a new producer off the
 * stage; this tab drops its camera and screen at once, then reloads into the
 * new studio view (a producer's push-to-talk, or a guest's backstage) with a
 * fresh seat. Roles never change during a take, so the reload loses nothing;
 * it still waits for a finished take's upload. The one-line notice (Meet's
 * "You're now a co-host") is shown after the reload.
 */

const noticeKey = (sessionId: string) => `cue:role-notice:${sessionId}`;
const NOTICE_MS = 8000;

function takeNotice(sessionId: string): string | null {
  try {
    const text = sessionStorage.getItem(noticeKey(sessionId));
    if (text) sessionStorage.removeItem(noticeKey(sessionId));
    return text;
  } catch {
    return null;
  }
}

function stopPublishingVideo(room: ReturnType<ReturnType<typeof useResilientStudio>['getRoom']>): void {
  if (!room) return;
  void room.localParticipant.setCameraEnabled(false).catch((e: unknown) => logger.warn('Role change: camera not stopped', e));
  void room.localParticipant.setScreenShareEnabled(false).catch((e: unknown) => logger.warn('Role change: screen not stopped', e));
}

export function RoleChangeWatcher({ sessionId, role }: { sessionId: string; role: StudioRole }) {
  const { socket } = useSocket();
  const { getRoom } = useStudioActions();
  const upload = useMyUpload();
  const [pending, setPending] = useState<CrewRole | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const text = takeNotice(sessionId);
    if (!text) return;
    setNotice(text);
    const t = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(t);
  }, [sessionId]);

  useEffect(() => {
    if (!socket || role === 'host') return;
    const onChanged = (e: { sessionId?: string; role?: string }) => {
      if (e.sessionId !== sessionId || (e.role !== 'producer' && e.role !== 'guest') || e.role === role) return;
      if (e.role === 'producer') stopPublishingVideo(getRoom());
      setPending(e.role);
    };
    socket.on('role-changed', onChanged);
    return () => { socket.off('role-changed', onChanged); };
  }, [socket, sessionId, role, getRoom]);

  const waiting = uploadInFlight(upload);
  useEffect(() => {
    if (!pending || waiting) return;
    try { sessionStorage.setItem(noticeKey(sessionId), roleNotice(pending)); } catch { /* the notice is only skipped */ }
    markRoleReload();
    window.location.reload();
  }, [pending, waiting, sessionId]);

  const text = pending
    ? `${roleNotice(pending).split('.')[0]}. ${waiting ? 'Switching once your recording finishes uploading.' : 'Switching your seat…'}`
    : notice;
  if (!text) return null;
  return (
    <div role="status" data-testid="role-notice" className="pointer-events-none fixed left-1/2 top-[4.25rem] z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] font-medium text-black shadow-[0_3px_0_0_#000]">
      {text}
    </div>
  );
}
