'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { rememberToken } from '@/lib/auth/rememberToken';
import { GUEST_SESSION_KEY } from '@/components/tape/GuestHome';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { tapeFontVars } from '@/components/tape/fonts';
import { Wordmark } from '@/components/tape/SiteChrome';
import { AlreadyOnShow, MeetingFull, ProducerSignIn } from '@/components/tape/invite/JoinNotices';
import { joinMode, type JoinViewer } from '@/lib/studio/joinMode';
import { WaitingRoomCard } from '@/components/tape/invite/WaitingRoomCard';

interface JoinSession {
  id: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  status: string;
  audioOnly?: boolean;
  /** A meeting: transcribed, never recorded. */
  kind?: 'show' | 'meeting';
  /** A meeting: what its workspace's meeting rules mean for someone joining (backend utils/meetingPolicy.ts noticeLines). */
  meetingNotice?: string[];
  /** False when the workspace's rules do not transcribe someone joining this way. */
  meetingTranscribed?: boolean;
  /** False: just a call (mtg-plain-call), nothing transcribed unless the host turns on notes. */
  meetingNotes?: boolean;
  /** Opened through the producer link: they run the show off camera. */
  asProducer?: boolean;
}

/**
 * Public join page — the Google-Meet-style link target. Anyone with the link
 * resolves the session by its share token (no auth), then either joins as a
 * guest (just a display name) or signs in. No studio-creation flow. A browser
 * already signed in as the host or a producer is never switched to a guest,
 * and the producer link needs a real account (lib/studio/joinMode.ts).
 */
export default function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const { user, refetchUser } = useUserProfile();
  const [session, setSession] = useState<JoinSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The link may be fine: the server could not be reached (offline, or a blocked certificate). */
  const [offline, setOffline] = useState<false | 'network' | 'server'>(false);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [guestName, setGuestName] = useState('');
  /** Who the browser is signed in as, and their seat here (the server's answer). */
  const [viewer, setViewer] = useState<JoinViewer | null>(null);
  const userId = user?.id ?? null;

  useEffect(() => {
    let alive = true;
    setLoading(true); setError(null); setOffline(false);
    let bearer: string | null = null;
    try { bearer = localStorage.getItem('token'); } catch { /* the cookie still says who they are */ }
    fetch(`${API_BASE_URL}/api/sessions/join/${token}`, {
      credentials: 'include',
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
      signal: AbortSignal.timeout(15_000),
    })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!alive) return;
        if (r.ok && body.session) { setSession(body.session); setViewer(body.viewer ?? null); }
        // Only the server saying the link is unknown or over blames the link; a fault on our side does not.
        else if (r.status >= 500 || r.status === 429 || (r.ok && !body.session)) setOffline('server');
        else setError(body.message || 'This join link is invalid or has expired.');
      })
      .catch((e) => { logger.error('Join resolve failed', e); if (alive) setOffline('network'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [token, attempt, userId]);

  // Back online: try the link again by itself.
  useEffect(() => {
    if (!offline) return;
    const again = () => setAttempt((n) => n + 1);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [offline]);

  const [entering, setEntering] = useState(false);
  const [enterError, setEnterError] = useState<string | null>(null);
  /** A meeting's waiting room: the session they knocked at, until the host decides (components/tape/invite/WaitingRoomCard.tsx). */
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  /** The meeting is at its plan's size: the name they typed, kept for Try again. */
  const [full, setFull] = useState<{ name?: string } | null>(null);
  const admitted = useCallback(() => { if (waitingFor) router.push(`/studio/${waitingFor}`); }, [waitingFor, router]);

  // Entering puts the visitor on the session's crew (and makes an
  // account-free guest identity when nobody is signed in). The server
  // decides the role from the invite list, so no role travels in the URL.
  const enter = async (name?: string) => {
    if (!session || entering) return;
    const inviteHint = new URLSearchParams(window.location.search).get('i');
    setEntering(true);
    setEnterError(null);
    try {
      const r = await fetch(`${API_BASE_URL}/api/sessions/join/${token}/enter`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        // `i`: their own invite email's address hint, kept only to pre-fill their own sign-up on the end screen.
        body: JSON.stringify({ ...(name ? { name } : {}), ...(inviteHint ? { invite: inviteHint } : {}) }),
      });
      const body = await r.json().catch(() => ({}));
      // Not an error: the meeting is at its size (backend services/billing/meetingSeats.ts).
      if (r.status === 403 && body.code === 'meeting-full') { setFull({ name }); setEntering(false); return; }
      setFull(null);
      if (!r.ok) throw new Error(body.message || body.error || 'Could not join this session.');
      if (body.accessToken) rememberToken(body.accessToken);
      if (r.status === 202 && body.waiting) {
        if (!user) await refetchUser();
        setWaitingFor(String(body.sessionId));
        setEntering(false);
        return;
      }
      try { localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify({ id: body.sessionId, name: session.name })); } catch { /* the guest page just has no link back */ }
      if (!user) await refetchUser();
      // A guest from their booking email: the booking key goes on to the green room, which offers the release (components/studio/greenroom/BookedRelease.tsx).
      const booking = new URLSearchParams(window.location.search).get('b');
      router.push(`/studio/${body.sessionId}${booking ? `?b=${encodeURIComponent(booking)}` : ''}`);
    } catch (e) {
      logger.error('Join enter failed', e);
      // A network failure reads "Failed to fetch" in the browser: say what it means instead.
      setEnterError(e instanceof TypeError ? 'Can’t reach Cue right now. Check your connection, then try again.' : e instanceof Error ? e.message : 'Could not join this session.');
      setEntering(false);
    }
  };

  const joinAsGuest = () => { if (guestName.trim()) void enter(guestName.trim()); };
  const joinAsMember = () => { void enter(); };

  const signInToJoin = () => {
    router.push(`/signin?redirect=${encodeURIComponent(`/join/${token}`)}`);
  };

  const mode = joinMode(Boolean(session?.asProducer), Boolean(user), viewer);
  const goToOwnSeat = () => { if (session) router.push(`/studio/${session.id}`); };

  const when = session?.date ? new Date(session.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
  const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
  const PRIMARY = `h-12 w-full rounded-full border-2 border-black bg-[#C7F000] text-[15px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none ${FOCUS}`;

  // The first screen every guest sees, in the light tape look of the green room it leads to.
  // Phones (Meet / Riverside mobile join): sized to the visible screen (dvh), the card hugs the top
  // instead of sitting under the keyboard, and the name field is 16 px so iOS does not zoom in.
  return (
    <div className={`${tapeFontVars} flex min-h-dvh flex-col bg-white font-tape text-black`}>
      <header className="flex h-[60px] items-center px-5 sm:px-6"><Wordmark className="!text-[20px]" /></header>
      <main className="grid flex-1 place-items-center px-4 pb-[max(env(safe-area-inset-bottom),60px)] max-sm:place-items-start max-sm:pb-[max(env(safe-area-inset-bottom),24px)] max-sm:pt-2">
        <div className="w-full min-w-0 max-w-md rounded-[24px] border-2 border-black bg-white p-7 shadow-[0_4px_0_0_#000] max-sm:p-5 sm:p-8">
          {loading ? (
            <div className="flex items-center justify-center py-12" role="status" aria-label="Loading">
              <span className="h-7 w-7 animate-spin rounded-full border-2 border-black/15 border-t-black" />
            </div>
          ) : waitingFor ? (
            <WaitingRoomCard sessionId={waitingFor} meetingName={session?.name ?? ''} onAdmitted={admitted} />
          ) : full ? (
            <MeetingFull busy={entering} onRetry={() => { void enter(full.name); }} />
          ) : offline ? (
            <div className="py-4 text-center">
              <h1 className="font-tape-display text-[24px] font-medium leading-tight">{offline === 'server' ? 'Cue is having trouble right now' : <>Can&apos;t reach Cue right now</>}</h1>
              <p className="mt-2 text-[14px] text-[#4A4E55]">{offline === 'server' ? 'Your link is fine. Try again in a moment.' : 'Your link is probably fine. Check your connection, then try again.'}</p>
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] font-medium text-black hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">Try again</button>
            </div>
          ) : error ? (
            <div className="py-4 text-center">
              <h1 className="font-tape-display text-[24px] font-medium leading-tight">This link does not work</h1>
              <p className="mt-2 text-[14px] text-[#4A4E55]">{/[.!?]$/.test(error.trim()) ? error : `${error}.`} Ask the host to send you a new one.</p>
            </div>
          ) : session ? (
            <>
              <span className="inline-block rounded-full border-[1.5px] border-black bg-[#C7F000] px-2.5 py-0.5 text-[12px] font-semibold">{session.asProducer ? <>You&apos;re invited as a producer</> : <>You&apos;re invited</>}</span>
              <h1 className="mt-3 break-words font-tape-display text-[30px] font-medium leading-tight tracking-[-0.01em] max-sm:text-[26px]">{session.name}</h1>
              {(when || session.startTime) && (
                <p className="mt-1 text-[14px] text-[#4A4E55]">{[when, session.startTime ? `${session.startTime}${session.endTime ? `–${session.endTime}` : ''}` : ''].filter(Boolean).join(' · ')}</p>
              )}
              {/* Riverside's producer invite: what a producer does, and that they are not on camera or recorded. */}
              {session.asProducer && <p role="note" className="mt-3 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px]"><span className="font-semibold">You help run the show.</span> Scenes, guests and recording, from off stage. You are not seen by viewers and not recorded.</p>}
              {session.kind === 'meeting' && (
                <div role="note" className="mt-3 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px]" data-testid="join-meeting-notice">
                  {session.meetingNotes === false
                    ? <p><span className="font-semibold">Just a call — nothing is transcribed.</span> If the host turns on notes, everyone is told in the call.</p>
                    : session.meetingTranscribed === false
                    ? <p><span className="font-semibold">You are not transcribed in this meeting — no audio or video is saved.</span></p>
                    : <p><span className="font-semibold">Transcribing this meeting — no audio or video is saved.</span> What people say is kept as text for the host.</p>}
                  {session.meetingNotice && session.meetingNotice.length > 0 && (
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[#4A4E55]">{session.meetingNotice.map((l) => <li key={l}>{l}</li>)}</ul>
                  )}
                </div>
              )}
              {session.audioOnly && !session.asProducer && <p role="note" className="mt-3 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px]"><span className="font-semibold">Audio only.</span> Only your voice is recorded, never your camera.</p>}

              {mode.kind === 'already-crew' ? (
                <AlreadyOnShow role={mode.role} name={mode.name} onJoinAsSelf={goToOwnSeat} />
              ) : mode.kind === 'producer-sign-in' ? (
                <ProducerSignIn guestName={mode.guestName} onSignIn={signInToJoin} />
              ) : user ? (
                <div className="mt-6 space-y-2">
                  <button type="button" onClick={joinAsMember} disabled={entering} className={PRIMARY}>
                    <span className="block truncate px-4">{entering ? 'Joining…' : `Continue as ${user.name}`}</span>
                  </button>
                  <p className="text-center text-[13px] text-[#4A4E55]">{session.asProducer ? 'You join as a producer.' : <>You&apos;ll join with the role the host gave you.</>}</p>
                </div>
              ) : (
                <div className="mt-6 space-y-3">
                  <label className="block text-[14px] font-semibold" htmlFor="guest-name">Your name</label>
                  <input
                    id="guest-name"
                    type="text"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') joinAsGuest(); }}
                    placeholder="Your name"
                    autoFocus
                    autoComplete="name"
                    aria-invalid={Boolean(enterError) || undefined}
                    aria-describedby={enterError ? "join-error" : undefined}
                    className="h-12 w-full rounded-[14px] border-[1.5px] border-[#878C93] bg-white px-4 text-[16px] text-black sm:text-[15px] outline-none placeholder:text-[#6B6F76] focus:border-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
                  />
                  <button type="button" onClick={joinAsGuest} disabled={!guestName.trim() || entering} className={PRIMARY}>
                    {entering ? 'Joining…' : 'Join now'}
                  </button>
                  <p className="text-center text-[13px] text-[#4A4E55]">No download, no account. You check your camera and mic next.</p>
                </div>
              )}

              {enterError && <p id="join-error" role="alert" className="mt-3 text-center text-[14px] text-[#C42A14]">{enterError}</p>}

              {mode.kind === 'guest' && (
                <p className="mt-5 border-t border-black/10 pt-4 text-center text-[14px] text-[#4A4E55]">
                  Have an account?{' '}
                  <button type="button" onClick={signInToJoin} className={`inline-flex min-h-11 items-center font-medium text-black underline underline-offset-4 ${FOCUS}`}>Sign in to join</button>
                </p>
              )}
            </>
          ) : null}
        </div>
      </main>
    </div>
  );
}
