import { useEffect, useState } from 'react';
import { API_BASE_URL } from '@/lib/api-config';

/**
 * The session's name (studio header) and its crew: everyone who has opened the
 * join link, used for the backstage "not here yet" list. Re-read every 20
 * seconds while `poll` is on, since people open the link during the show.
 */

export interface CrewEntry { userId: string; name: string; role: 'producer' | 'guest'; email?: string }
export interface Invitee { email: string; role: string }
/** `invitees` are only returned to the host. */
export interface SessionInfo { name: string; crew: CrewEntry[]; invitees: Invitee[] }

export function useSessionInfo(sessionId: string, poll: boolean): SessionInfo {
  const [info, setInfo] = useState<SessionInfo>({ name: '', crew: [], invitees: [] });
  useEffect(() => {
    let alive = true;
    const load = () => {
      const token = localStorage.getItem('token');
      fetch(`${API_BASE_URL}/api/sessions/${sessionId}`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { session?: { name?: string; crew?: CrewEntry[]; invitees?: Invitee[] } } | null) => {
          if (!alive || !d?.session) return;
          setInfo({
            name: d.session.name ?? '',
            crew: (d.session.crew ?? []).map((c) => ({ userId: String(c.userId), name: c.name, role: c.role, email: c.email })),
            invitees: (d.session.invitees ?? []).filter((i) => i.role !== 'audience'),
          });
        })
        .catch(() => { /* header falls back to a plain label */ });
    };
    load();
    const id = poll ? window.setInterval(load, 20000) : 0;
    return () => { alive = false; window.clearInterval(id); };
  }, [sessionId, poll]);
  return info;
}
