'use client';

import { useCallback, useEffect, useState } from 'react';
import { InviteLinks } from '@/components/studio/InviteLinks';
import { InviteSheet } from '@/components/tape/invite/InviteSheet';
import { useSession, type Session } from '@/contexts/SessionContext';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * Invite people from inside a live studio: the same panel and API as home and
 * Bookings (Riverside's in-studio "Invite": email with a role, the calendar
 * event, Resend and Remove, a ready message), so nothing differs by where you
 * are. A producer, or a host whose session is not in their loaded list, gets
 * the session fetched here; producers see no invite list (the server hides it).
 * Under it, the two join links with "New link" to shut out an old one.
 */

type Raw = Session & { _id?: string };

/** The session from the host's list, or fetched by id when it is not there. */
export function useStudioInviteSession(sessionId: string, wanted: boolean): { session: Session | null; reload: () => Promise<void> } {
  const { sessions } = useSession();
  const listed = sessions.find((s) => s.id === sessionId) ?? null;
  const [own, setOwn] = useState<Session | null>(null);
  const reload = useCallback(async () => {
    const token = localStorage.getItem('token');
    try {
      const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const raw = ((await r.json()) as { session: Raw }).session;
      setOwn({ ...raw, id: raw.id ?? raw._id ?? sessionId, invitees: raw.invitees ?? [] });
    } catch (e) { logger.error('Studio invite session failed', e); }
  }, [sessionId]);
  useEffect(() => { if (wanted && !listed && !own) void reload(); }, [wanted, listed, own, reload]);
  return { session: listed ?? own, reload: listed ? async () => undefined : reload };
}

interface InvitePeopleModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
}

export function StudioLinksSection({ sessionId }: { sessionId: string }) {
  return (
    <section className="space-y-2 pt-2">
      <p className="text-[15px] font-semibold">Join links</p>
      <p className="text-[13px] text-[#4A4E55]">Make a new link to shut out an old one; people already in stay in.</p>
      <InviteLinks sessionId={sessionId} compact />
    </section>
  );
}

export default function InvitePeopleModal({ isOpen, onClose, sessionId }: InvitePeopleModalProps) {
  const { session, reload } = useStudioInviteSession(sessionId, isOpen);
  if (!isOpen || !session) return null;
  return <InviteSheet session={session} onClose={onClose} onChanged={reload} extra={<StudioLinksSection sessionId={sessionId} />} />;
}
