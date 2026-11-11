'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { rememberToken } from '@/lib/auth/rememberToken';
import { GUEST_SESSION_KEY } from '@/components/tape/GuestHome';
import { useUserProfile } from '@/contexts/UserProfileContext';

interface JoinSession {
  id: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  status: string;
}

/**
 * Public join page — the Google-Meet-style link target. Anyone with the link
 * resolves the session by its share token (no auth), then either joins as a
 * guest (just a display name) or signs in. No studio-creation flow.
 */
export default function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const { user, refetchUser } = useUserProfile();
  const [session, setSession] = useState<JoinSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [guestName, setGuestName] = useState('');

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/sessions/join/${token}`)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!alive) return;
        if (r.ok && body.session) setSession(body.session);
        else setError(body.message || 'This join link is invalid or has expired.');
      })
      .catch((e) => { logger.error('Join resolve failed', e); if (alive) setError('Could not reach the server.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [token]);

  const [entering, setEntering] = useState(false);
  const [enterError, setEnterError] = useState<string | null>(null);

  // Entering puts the visitor on the session's crew (and makes an
  // account-free guest identity when nobody is signed in). The server
  // decides the role from the invite list, so no role travels in the URL.
  const enter = async (name?: string) => {
    if (!session || entering) return;
    setEntering(true);
    setEnterError(null);
    try {
      const r = await fetch(`${API_BASE_URL}/api/sessions/join/${token}/enter`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(name ? { name } : {}),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.message || body.error || 'Could not join this session.');
      if (body.accessToken) rememberToken(body.accessToken);
      try { localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify({ id: body.sessionId, name: session.name })); } catch { /* the guest page just has no link back */ }
      if (!user) await refetchUser();
      router.push(`/studio/${body.sessionId}/lobby`);
    } catch (e) {
      logger.error('Join enter failed', e);
      setEnterError(e instanceof Error ? e.message : 'Could not join this session.');
      setEntering(false);
    }
  };

  const joinAsGuest = () => { if (guestName.trim()) void enter(guestName.trim()); };
  const joinAsMember = () => { void enter(); };

  const signInToJoin = () => {
    router.push(`/signin?redirect=${encodeURIComponent(`/join/${token}`)}`);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-cue-bg px-4 font-body text-cue-text">
      <div className="w-full max-w-md rounded-cue-xl border border-white/[0.08] bg-cue-surface p-8 shadow-cue-panel">
        {/* Brand */}
        <div className="mb-6 flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-cue-lime font-display text-base font-semibold text-cue-bg">C</span>
          <span className="font-display text-xl font-medium tracking-tight">Cue</span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-cue-lime" />
          </div>
        ) : error ? (
          <div className="py-6 text-center">
            <h1 className="mb-2 font-display text-xl font-medium tracking-tight">Can’t join this session</h1>
            <p className="text-sm text-cue-muted">{error}</p>
          </div>
        ) : session ? (
          <>
            <p className="font-cockpit text-[11px] font-semibold uppercase tracking-wider text-cue-lime">
              You’re invited to join
            </p>
            <h1 className="mt-1 font-display text-2xl font-medium tracking-tight">{session.name}</h1>
            <p className="mt-1 text-sm text-cue-muted">
              {session.startTime}{session.endTime ? `–${session.endTime}` : ''}
            </p>

            {user ? (
            <div className="mt-6 space-y-3">
              <button
                onClick={joinAsMember}
                disabled={entering}
                className="h-11 w-full rounded-full bg-cue-lime text-sm font-medium text-cue-bg transition-all hover:brightness-105"
              >
                Continue as {user.name}
              </button>
              <p className="text-center text-sm text-cue-muted">
                You&apos;ll join with the role the host gave you.
              </p>
            </div>
            ) : (
            <div className="mt-6 space-y-3">
              <input
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') joinAsGuest(); }}
                placeholder="Your name"
                autoFocus
                className="h-11 w-full rounded-cue-lg border border-white/[0.08] bg-cue-raised px-3.5 text-sm text-cue-text placeholder-cue-faint outline-none transition-colors focus:border-cue-lime/55 focus:ring-2 focus:ring-cue-lime/30"
              />
              <button
                onClick={joinAsGuest}
                disabled={!guestName.trim() || entering}
                className="h-11 w-full rounded-full bg-cue-lime text-sm font-medium text-cue-bg transition-all hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {entering ? 'Joining…' : 'Join now'}
              </button>
            </div>
            )}

            {enterError && (
              <p role="alert" className="mt-3 text-center text-sm text-cue-danger">{enterError}</p>
            )}

            {!user && (
              <div className="mt-4 text-center text-sm text-cue-muted">
                Have an account?{' '}
                <button onClick={signInToJoin} className="font-medium text-cue-lime transition-colors hover:brightness-110">
                  Sign in to join
                </button>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
