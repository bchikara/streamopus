'use client';

import { use, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useRecording } from '@/contexts/RecordingContext';
import { useSession } from '@/contexts/SessionContext';
import { API_BASE_URL } from '@/lib/api-config';
import { StudioRole } from '@/types/studio';

import { StudioLoading } from '@/components/studio/StudioLoading';
import { GreenRoom } from '@/components/studio/greenroom/GreenRoom';
import { tapeFontVars } from '@/components/tape/fonts';
import { LoadFailed } from '@/components/tape/states/LoadFailed';
import { asLoadError, failureOfResponse, type LoadError } from '@/lib/net/loadError';
import { onReachability } from '@/lib/net/reachability';
import { useStudioActions, useStudioState } from '@/contexts/studioStores';
import { useStudioIdentityGuard } from '@/hooks/useStudioIdentityGuard';
import { StudioRemovedLine } from '@/components/studio/StudioRemovedLine';
import { RoleChangeWatcher } from '@/components/studio/roles/RoleChangeWatcher';
import { BreakoutLayer } from '@/components/studio/breakouts/BreakoutLayer';
import { PhoneCameraLayer } from '@/components/studio/phoneCamera/PhoneCameraLayer';
import { AskToJoin } from '@/components/studio/askToJoin/AskToJoin';
import { JoinRequests } from '@/components/studio/askToJoin/JoinRequests';

/*
 * Each seat's studio is its own chunk: a guest no longer downloads the host's
 * control room (scenes, Go live, the show, the whiteboard panel) and the green
 * room opens on less code. The chunk for this person's seat is fetched while
 * they are in the green room (preloadSeat), so Enter does not wait for it.
 */
const loadHost = () => import('@/components/studio/views/HostView');
const loadProducer = () => import('@/components/studio/views/ProducerView');
const loadGuest = () => import('@/components/studio/views/GuestView');
const loadMeeting = () => import('@/components/studio/meeting/MeetingStudio');
const opening = () => <StudioLoading label="Opening the studio" detail="Getting your seat ready" />;
const HostView = dynamic(loadHost, { ssr: false, loading: opening });
const ProducerView = dynamic(loadProducer, { ssr: false, loading: opening });
const GuestView = dynamic(loadGuest, { ssr: false, loading: opening });
const MeetingStudio = dynamic(() => loadMeeting().then((m) => m.MeetingStudio), { ssr: false, loading: opening });

function preloadSeat(role: StudioRole, meeting: boolean): void {
  const load = meeting ? loadMeeting : role === 'host' ? loadHost : role === 'producer' ? loadProducer : loadGuest;
  load().catch(() => undefined);
}

interface SessionData {
  _id: string;
  userId: string;
  projectId?: string;
  slug?: string;
  name?: string;
  /** 'meeting': transcript only, nothing recorded (components/studio/meeting). */
  kind?: 'show' | 'meeting';
}

/** Set for this tab once they pass the green room, so a refresh drops them straight back into the studio. */
const enteredKey = (id: string) => `cue:entered:${id}`;
const readEntered = (id: string) => { try { return sessionStorage.getItem(enteredKey(id)) === '1'; } catch { return false; } };

interface StudioPageProps {
  params: Promise<{ sessionId: string }>;
}

/** 'failed': Cue did not answer or answered with a fault; never shown as "not on this session". */
type Access = 'loading' | 'ok' | 'signin' | 'denied' | 'failed';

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
  const { user, loading: userLoading, error: userError } = useUserProfile();
  const [failure, setFailure] = useState<LoadError | null>(null);
  const [round, setRound] = useState(0);
  const [userRole, setUserRole] = useState<StudioRole | null>(null);
  const [access, setAccess] = useState<Access>('loading');
  const [meeting, setMeeting] = useState<{ name: string } | null>(null);
  const { startSession } = useRecording();
  const { setProjectIdForSession } = useSession();
  const { stopStudio } = useStudioActions();
  const { removed } = useStudioState();
  // Who this tab took its seat as. The profile is shared by every tab of the browser, so
  // a guest link opened elsewhere can change it; this tab then stops instead of switching.
  const [joinedUserId, setJoinedUserId] = useState<string | null>(null);
  const joinedRef = useRef<string | null>(null);
  useStudioIdentityGuard({ joinedUserId, profileUserId: user?.id ?? null, stop: stopStudio });

  // The server decides who may be here and as what: the owner is host,
  // crew (people who entered through the join link) have their given role.
  useEffect(() => {
    if (!ref || userLoading || removed) return;
    // Another account now (or signed out in another tab): the guard shows why; no re-seat as them.
    if (joinedRef.current && user?.id !== joinedRef.current) return;
    // The profile failing to load (server down) is not being signed out.
    if (!user) {
      const why = userError ? asLoadError(userError) : null;
      if (why && why.kind !== 'signed-out') { setFailure(why); setAccess('failed'); } else setAccess('signin');
      return;
    }
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    // Only a retry after a failure shows "Opening" again; a live studio is never unmounted by a re-check.
    setAccess((a) => (a === 'failed' ? 'loading' : a));
    fetch(`${API_BASE_URL}/api/sessions/${encodeURIComponent(ref)}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(15_000),
    })
      .then(async (r) => {
        if (r.status === 401) { setAccess('signin'); return; }
        if (r.status === 403 || r.status === 404) { setAccess('denied'); return; }
        if (!r.ok) { setFailure(failureOfResponse(r)); setAccess('failed'); return; }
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
        setMeeting(data.session.kind === 'meeting' ? { name: data.session.name ?? '' } : null);
        if (!joinedRef.current && user.id) { joinedRef.current = user.id; setJoinedUserId(user.id); }
        setAccess('ok');
      })
      .catch((e: unknown) => { setFailure(asLoadError(e)); setAccess('failed'); });
  }, [ref, user, userLoading, userError, round, setProjectIdForSession, searchParams, removed]);

  // Cue reachable again: try once more by itself.
  useEffect(() => onReachability((up) => { if (up && access === 'failed') setRound((n) => n + 1); }), [access]);

  useEffect(() => {
    if (access === 'signin' && !removed) router.replace(`/signin?redirect=${encodeURIComponent(`/studio/${ref}`)}`);
  }, [access, ref, router, removed]);

  // Fetch this seat's studio code while the green room is up.
  useEffect(() => { if (userRole && access === 'ok') preloadSeat(userRole, Boolean(meeting)); }, [userRole, access, meeting]);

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

  if (removed) return <StudioRemovedLine why={removed} nowName={user && user.id !== joinedUserId ? user.name : null} />;

  // No seat here: still no session details, but they may ask the host to let them in (components/studio/askToJoin).
  if (access === 'denied') return <AskToJoin studioRef={ref} name={user?.name ?? ''} onAdmitted={() => setRound((n) => n + 1)} />;

  if (access === 'failed' && failure) {
    return (
      <div className={`${tapeFontVars} flex min-h-dvh items-center justify-center bg-white px-4 font-tape text-black`}>
        <div className="w-full max-w-md">
          <h1 className="mb-4 font-tape-display text-[28px] font-semibold tracking-tight">Can’t open the studio right now</h1>
          <LoadFailed error={failure} what="this session" onRetry={() => setRound((n) => n + 1)} />
          <p className="mt-3 text-[14px] text-[#6B6F76]">Your link is fine. Anything already recorded is kept.</p>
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

  // A meeting has its own room: people, chat and the live transcript, never the recording studio.
  if (meeting) return <><MeetingStudio sessionId={sessionId} role={userRole === 'audience' ? 'guest' : userRole} title={meeting.name} />{userRole !== 'host' && <RoleChangeWatcher sessionId={sessionId} role={userRole} />}</>;
  // Breakout rooms sit over every view (components/studio/breakouts).
  if (userRole === 'host') return <><HostView sessionId={sessionId} /><BreakoutLayer sessionId={sessionId} role="host" /><PhoneCameraLayer sessionId={sessionId} role="host" /><JoinRequests sessionId={sessionId} /></>;
  // The host can change a producer's or guest's seat mid-session; this tab then reloads into the new view.
  return (
    <>
      {userRole === 'producer' ? <ProducerView sessionId={sessionId} /> : <GuestView sessionId={sessionId} />}
      <RoleChangeWatcher sessionId={sessionId} role={userRole} />
      <BreakoutLayer sessionId={sessionId} role={userRole === 'producer' ? 'producer' : 'guest'} />
      <PhoneCameraLayer sessionId={sessionId} role={userRole === 'producer' ? 'producer' : 'guest'} />
      {userRole === 'producer' && <JoinRequests sessionId={sessionId} />}
    </>
  );
}
