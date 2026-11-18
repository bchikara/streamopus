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
import { GreenRoom } from '@/components/studio/greenroom/GreenRoom';
import { tapeFontVars } from '@/components/tape/fonts';

interface SessionData {
  _id: string;
  userId: string;
  projectId?: string;
  slug?: string;
}

/** Set for this tab once they pass the green room, so a refresh drops them straight back into the studio. */
const enteredKey = (id: string) => `cue:entered:${id}`;
const readEntered = (id: string) => { try { return sessionStorage.getItem(enteredKey(id)) === '1'; } catch { return false; } };

interface StudioPageProps {
  params: Promise<{ sessionId: string }>;
}

type Access = 'loading' | 'ok' | 'signin' | 'denied';

/**
 * The studio at its readable address, /studio/<slug> (the old id still works
 * and is swapped for the slug in the address bar). The green room and the
 * studio share the address: the green room shows here first, then the studio.
 */
export default function StudioPage({ params }: StudioPageProps) {
  const { sessionId: ref } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  // The session's real id, once the address is resolved; everything below talks to the server with it.
  const [sessionId, setSessionId] = useState<string>('');
  const [entered, setEntered] = useState(false);
  const { user, loading: userLoading } = useUserProfile();
  const [userRole, setUserRole] = useState<StudioRole | null>(null);
  const [access, setAccess] = useState<Access>('loading');
  const { startSession } = useRecording();
  const { setProjectIdForSession } = useSession();

  // The server decides who may be here and as what: the owner is host,
  // crew (people who entered through the join link) have their given role.
  useEffect(() => {
    if (!ref || userLoading) return;
    if (!user) { setAccess('signin'); return; }
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    fetch(`${API_BASE_URL}/api/sessions/${encodeURIComponent(ref)}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async (r) => {
        if (r.status === 401) { setAccess('signin'); return; }
        if (!r.ok) { setAccess('denied'); return; }
        const data: { session?: SessionData; role?: StudioRole } = await r.json();
        if (!data.session || !data.role) { setAccess('denied'); return; }
        const id = String(data.session._id);
        setSessionId(id);
        // Old links (?fromSetup=true from before) count as already past the green room.
        if (searchParams.get('fromSetup') === 'true') { try { sessionStorage.setItem(enteredKey(id), '1'); } catch { /* per tab only */ } }
        setEntered(readEntered(id));
        // Show the readable address without reloading the page.
        if (data.session.slug && ref !== data.session.slug) window.history.replaceState(window.history.state, '', `/studio/${data.session.slug}${window.location.search}`);
        // Recording needs the projectId, and SessionContext state does not
        // survive navigation into this route, so rehydrate it here (MC-1).
        if (data.session.projectId) setProjectIdForSession(data.session.projectId);
        setUserRole(data.role);
        setAccess('ok');
      })
      .catch(() => setAccess('denied'));
  }, [ref, user, userLoading, setProjectIdForSession, searchParams]);

  useEffect(() => {
    if (access === 'signin') router.replace(`/signin?redirect=${encodeURIComponent(`/studio/${ref}`)}`);
  }, [access, ref, router]);

  useEffect(() => {
    if (sessionId && userRole && entered && access === 'ok') startSession(sessionId);
  }, [sessionId, userRole, entered, access, startSession]);

  // Leaving the studio inside the app (not a refresh) means the next visit starts in the green room again.
  useEffect(() => {
    if (!entered || !sessionId) return;
    return () => { try { sessionStorage.removeItem(enteredKey(sessionId)); } catch { /* per tab only */ } };
  }, [entered, sessionId]);

  // In the studio (past the green room) the light tape theme applies to everything, dialogs included (globals.css .tape-studio).
  useEffect(() => {
    if (!entered) return;
    const classes = ['tape-studio', ...tapeFontVars.split(' ')];
    document.documentElement.classList.add(...classes);
    return () => document.documentElement.classList.remove(...classes);
  }, [entered]);

  const enter = () => {
    try { sessionStorage.setItem(enteredKey(sessionId), '1'); } catch { /* still enters, just not remembered */ }
    setEntered(true);
  };

  if (access === 'denied') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white px-4 text-center text-black">
        <div className="max-w-sm">
          <h1 className="mb-2 font-tape-display text-[28px] font-semibold tracking-tight text-black">You are not on this session yet</h1>
          <p className="text-[15px] text-[#4A4E55]">Open the join link the host sent you to get a seat.</p>
        </div>
      </div>
    );
  }

  if (access === 'signin') {
    return <StudioLoading label="Taking you to sign in" detail="Sign in, or use the join link the host sent you" />;
  }

  if (access !== 'ok' || !userRole || !sessionId) {
    return <StudioLoading label="Opening the studio" detail="Getting your seat ready" />;
  }

  if (!entered) return <GreenRoom sessionId={sessionId} onEnter={enter} />;

  if (userRole === 'host') return <HostView sessionId={sessionId} />;
  if (userRole === 'producer') return <ProducerView sessionId={sessionId} />;
  return <GuestView sessionId={sessionId} />;
}
