'use client';

import { use, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useRecording } from '@/contexts/RecordingContext';
import { useSession } from '@/contexts/SessionContext';
import { API_BASE_URL } from '@/lib/api-config';
import { StudioRole } from '@/types/studio';

import { StudioLoading } from '@/components/studio/StudioLoading';
import HostView from '@/components/studio/views/HostView';
import ProducerView from '@/components/studio/views/ProducerView';
import GuestView from '@/components/studio/views/GuestView';

interface SessionData {
  userId: string;
  projectId?: string;
}

interface StudioPageProps {
  params: Promise<{ sessionId: string }>;
}

type Access = 'loading' | 'ok' | 'signin' | 'denied';

export default function StudioPage({ params }: StudioPageProps) {
  const { sessionId } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromSetup = searchParams.get('fromSetup') === 'true';
  const { user, loading: userLoading } = useUserProfile();
  const [userRole, setUserRole] = useState<StudioRole | null>(null);
  const [access, setAccess] = useState<Access>('loading');
  const { startSession } = useRecording();
  const { setProjectIdForSession } = useSession();

  // The server decides who may be here and as what: the owner is host,
  // crew (people who entered through the join link) have their given role.
  useEffect(() => {
    if (!sessionId || userLoading) return;
    if (!user) { setAccess('signin'); return; }
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    fetch(`${API_BASE_URL}/api/sessions/${sessionId}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async (r) => {
        if (r.status === 401) { setAccess('signin'); return; }
        if (!r.ok) { setAccess('denied'); return; }
        const data: { session?: SessionData; role?: StudioRole } = await r.json();
        if (!data.session || !data.role) { setAccess('denied'); return; }
        // Recording needs the projectId, and SessionContext state does not
        // survive navigation into this route, so rehydrate it here (MC-1).
        if (data.session.projectId) setProjectIdForSession(data.session.projectId);
        setUserRole(data.role);
        setAccess('ok');
      })
      .catch(() => setAccess('denied'));
  }, [sessionId, user, userLoading, setProjectIdForSession]);

  // Everyone passes the green room first (camera, mic, name).
  useEffect(() => {
    if (access === 'signin') {
      // Keep the query: losing ?fromSetup on the way back sent people who had already passed the green room back to it.
      router.replace(`/signin?redirect=${encodeURIComponent(`/studio/${sessionId}${fromSetup ? '?fromSetup=true' : ''}`)}`);
    } else if (access === 'ok' && !fromSetup) {
      router.replace(`/studio/${sessionId}/lobby`);
    }
  }, [access, fromSetup, sessionId, router]);

  useEffect(() => {
    if (sessionId && userRole && fromSetup && access === 'ok') startSession(sessionId);
  }, [sessionId, userRole, fromSetup, access, startSession]);

  if (access === 'denied') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-cue-bg px-4 text-center">
        <div className="max-w-sm">
          <h1 className="mb-2 font-display text-2xl font-medium tracking-tight text-cue-text">You are not on this session yet</h1>
          <p className="text-sm text-cue-muted">Open the join link the host sent you to get a seat.</p>
        </div>
      </div>
    );
  }

  if (access === 'signin') {
    return <StudioLoading label="Taking you to sign in" detail="Sign in, or use the join link the host sent you" />;
  }

  if (!fromSetup || !userRole) {
    return <StudioLoading label="Opening the studio" detail="Getting your seat ready" />;
  }

  if (userRole === 'host') return <HostView sessionId={sessionId} />;
  if (userRole === 'producer') return <ProducerView sessionId={sessionId} />;
  return <GuestView sessionId={sessionId} />;
}
