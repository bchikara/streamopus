import { useEffect, useState } from 'react';
import { API_BASE_URL } from '@/lib/api-config';

/** The session's name for the studio header. Empty until loaded or if it fails. */
export function useSessionName(sessionId: string): string {
  const [name, setName] = useState('');
  useEffect(() => {
    let alive = true;
    const token = localStorage.getItem('token');
    fetch(`${API_BASE_URL}/api/sessions/${sessionId}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { session?: { name?: string } } | null) => { if (alive && d?.session?.name) setName(d.session.name); })
      .catch(() => { /* the header falls back to a plain label */ });
    return () => { alive = false; };
  }, [sessionId]);
  return name;
}
