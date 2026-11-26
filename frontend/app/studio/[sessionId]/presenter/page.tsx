'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useSocket } from '@/contexts/SocketContext';
import { API_BASE_URL } from '@/lib/api-config';
import { tapeFontVars } from '@/components/tape/fonts';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { PresenterView } from '@/components/studio/presenter/PresenterView';

/**
 * The presenter window for a session (/studio/<slug or id>/presenter),
 * opened from the studio's Presenter view button. It takes no seat in the
 * studio; who may use it is decided by the server (host, producers, and
 * guests the host lets advance slides).
 */

type Resolved = { id: string } | { error: 'signin' | 'denied' | 'failed' } | null;

function useSessionId(ref: string, signedIn: boolean, loading: boolean): Resolved {
  const [resolved, setResolved] = useState<Resolved>(null);
  useEffect(() => {
    if (loading) return;
    if (!signedIn) { setResolved({ error: 'signin' }); return; }
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    fetch(`${API_BASE_URL}/api/sessions/${encodeURIComponent(ref)}`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(15_000) })
      .then(async (r) => {
        if (r.status === 401) return setResolved({ error: 'signin' });
        if (!r.ok) return setResolved({ error: r.status === 403 || r.status === 404 ? 'denied' : 'failed' });
        const data: { session?: { _id?: string } } = await r.json();
        setResolved(data.session?._id ? { id: String(data.session._id) } : { error: 'denied' });
      })
      .catch(() => setResolved({ error: 'failed' }));
  }, [ref, signedIn, loading]);
  return resolved;
}

function Line({ title, line }: { title: string; line: string }) {
  return (
    <div className={`${tapeFontVars} grid min-h-dvh place-items-center bg-white px-6 text-center font-tape text-black`}>
      <div className="max-w-md">
        <h1 className="font-tape-display text-[26px] font-semibold">{title}</h1>
        <p className="mt-2 text-[15px] text-[#4A4E55]">{line}</p>
      </div>
    </div>
  );
}

export default function PresenterPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId: ref } = use(params);
  const router = useRouter();
  const { user, loading } = useUserProfile();
  const { socket } = useSocket();
  const resolved = useSessionId(ref, Boolean(user), loading);
  const error = resolved && 'error' in resolved ? resolved.error : null;

  useEffect(() => {
    if (error === 'signin') router.replace(`/signin?redirect=${encodeURIComponent(`/studio/${ref}/presenter`)}`);
  }, [error, ref, router]);

  if (error === 'denied') return <Line title="You are not on this session" line="Open the join link the host sent you first." />;
  if (error === 'failed') return <Line title="Can’t reach Cue right now" line="Reload this page to try again. The studio is not affected." />;
  if (!resolved || 'error' in resolved || !user) return <div className={tapeFontVars}><StudioLoading label="Opening the presenter view" detail="Getting the slides" /></div>;
  return <div className={tapeFontVars}><PresenterView socket={socket} sessionId={resolved.id} me={user.id} /></div>;
}
