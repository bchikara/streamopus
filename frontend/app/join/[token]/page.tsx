'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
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
  const { user } = useUserProfile();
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

  const joinAsGuest = () => {
    if (!session || !guestName.trim()) return;
    // Carry the guest name + flag into the setup/room flow.
    try { sessionStorage.setItem('guestName', guestName.trim()); } catch { /* ignore */ }
    router.push(`/studio/${session.id}/lobby?role=guest&guest=1&name=${encodeURIComponent(guestName.trim())}`);
  };

  // Signed-in visitor: enter through the authenticated studio route with no
  // forced role, so the room resolves their actual role (host/producer/guest)
  // from the session's invitee list — a producer invitee is no longer forced
  // in as a guest (MC-8).
  const joinAsMember = () => {
    if (!session) return;
    router.push(`/studio/${session.id}`);
  };

  const signInToJoin = () => {
    if (!session) return;
    router.push(`/signin?redirect=${encodeURIComponent(`/studio/${session.id}`)}`);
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
                disabled={!guestName.trim()}
                className="h-11 w-full rounded-full bg-cue-lime text-sm font-medium text-cue-bg transition-all hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Join now
              </button>
            </div>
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
