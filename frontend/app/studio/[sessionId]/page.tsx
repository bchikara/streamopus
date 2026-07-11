'use client';

import { use, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useRecording } from '@/contexts/RecordingContext';
import { useSession } from '@/contexts/SessionContext';
import { API_BASE_URL } from '@/lib/api-config';
import { StudioRole } from '@/types/studio';

import HostView from '@/components/studio/views/HostView';
import ProducerView from '@/components/studio/views/ProducerView';
import GuestView from '@/components/studio/views/GuestView';

interface SessionParticipant {
  userId: string;
  role: StudioRole;
}

interface SessionData {
  userId: string;
  projectId?: string;
  participants?: SessionParticipant[];
}

interface StudioPageProps {
  params: Promise<{ sessionId: string }>;
}

function isHost(session: SessionData, userId: string): boolean {
  return session.userId === userId;
}

function findParticipant(session: SessionData, userId: string): SessionParticipant | undefined {
  return session.participants?.find((p) => p.userId === userId);
}

export default function StudioPage({ params }: StudioPageProps) {
  const { sessionId } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromSetup = searchParams.get('fromSetup') === 'true';
  const inviteRole = searchParams.get('role') as 'guest' | 'producer' | null;
  const { user, loading: userLoading } = useUserProfile();
  const [userRole, setUserRole] = useState<StudioRole | null>(null);
  const { startSession } = useRecording();
  const { setProjectIdForSession } = useSession();
  const [sessionData, setSessionData] = useState<{ session: SessionData } | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);

  useEffect(() => {
    if (!sessionId || !user) {
      setSessionLoading(false);
      return;
    }
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    fetch(`${API_BASE_URL}/api/sessions/${sessionId}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data?.session) {
          setSessionData({ session: data.session });
          // The session is the source of truth for the studio (projectId).
          // Recording needs it and transient SessionContext state does not
          // survive navigation into this route, so rehydrate it here — this
          // is what lets Start Recording work for host and guest (MC-1).
          if (data.session.projectId) setProjectIdForSession(data.session.projectId);
        }
      })
      .catch(() => {})
      .finally(() => setSessionLoading(false));
  }, [sessionId, user, setProjectIdForSession]);

  useEffect(() => {
    if (!userLoading && !user) {
      if (inviteRole) {
        router.push(`/studio/${sessionId}/lobby?role=${inviteRole}`);
      } else {
        router.push(`/signin?redirect=${encodeURIComponent(`/studio/${sessionId}`)}`);
      }
    }
  }, [user, userLoading, inviteRole, sessionId, router]);

  const [hasHandledSetupRedirect, setHasHandledSetupRedirect] = useState(false);

  useEffect(() => {
    if (!user || !sessionData?.session || hasHandledSetupRedirect) return;

    const session = sessionData.session;

    if (!fromSetup) {
      let roleForSetup: StudioRole | null = inviteRole;

      if (isHost(session, user.id)) {
        roleForSetup = 'host';
      } else {
        const participant = findParticipant(session, user.id);
        if (participant) {
          roleForSetup = participant.role;
        } else if (!roleForSetup) {
          roleForSetup = 'guest';
        }
      }

      setHasHandledSetupRedirect(true);
      router.push(`/studio/${sessionId}/lobby${roleForSetup ? `?role=${roleForSetup}` : ''}`);
      return;
    }

    setHasHandledSetupRedirect(true);

    if (isHost(session, user.id)) {
      setUserRole('host');
      return;
    }

    const participant = findParticipant(session, user.id);
    if (participant) {
      setUserRole(participant.role);
      return;
    }

    if (inviteRole) {
      setUserRole(inviteRole);
      return;
    }

    setUserRole('guest');
  }, [user, sessionData, inviteRole, sessionId, router, fromSetup, hasHandledSetupRedirect]);

  useEffect(() => {
    if (sessionId && userRole && fromSetup) {
      startSession(sessionId);
    }
  }, [sessionId, userRole, fromSetup, startSession]);

  if (userLoading || sessionLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-opus-dark-900">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-opus-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-400">Loading studio...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-opus-dark-900">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-opus-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-400">Redirecting to login...</p>
        </div>
      </div>
    );
  }

  if (userRole === 'host') return <HostView sessionId={sessionId} />;
  if (userRole === 'producer') return <ProducerView sessionId={sessionId} />;
  if (userRole === 'guest') return <GuestView sessionId={sessionId} />;

  return (
    <div className="flex items-center justify-center min-h-screen bg-opus-dark-900">
      <div className="text-center">
        <div className="w-16 h-16 border-4 border-opus-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
        <p className="text-gray-400">Determining your role...</p>
      </div>
    </div>
  );
}
