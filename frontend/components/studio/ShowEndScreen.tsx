'use client';

import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/auth';
import { keepPrefill, loadGuestPrefill, type GuestPrefill } from '@/lib/growth/api';
import { X } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, DIALOG, FOCUS } from '@/components/tape/ui';
import { useMyUpload } from '@/lib/recording/uploadProgressStore';
import { uploadInFlight } from '@/lib/recording/uploadProgress';
import { MyUploadLine } from '@/components/studio/upload/MyUploadLine';
import { useUserProfile } from '@/contexts/UserProfileContext';

/**
 * The end of the show for everyone but the host (roles audit #22, P1-2). It
 * takes over the screen (Meet/Zoom) but stays useful until this person's own
 * take has uploaded: progress, then "Safe to close" (Riverside's
 * post-recording upload screen). Guests get a thank-you with what happens
 * next; a producer gets the host's recap. People without a Cue account see
 * one calm, dismissible line inviting them to make their own show (Loom's
 * "Made with Loom" and Riverside's guest end screen are the growth loop; it
 * never competes with Close and stays dismissed).
 */

export type EndReason = 'host-left' | 'host-ended' | 'producer-ended' | 'removed';

const GROWTH_HIDDEN = 'cue.endScreen.growthHidden';

function reasonLine(ended: EndReason): string {
  if (ended === 'removed') return 'The host removed you from this session.';
  if (ended === 'producer-ended') return 'The host did not come back, so the producer ended the show and the recording was saved.';
  if (ended === 'host-left') return 'The host lost their connection and did not come back, so the show was ended and the recording saved.';
  return 'The host ended the show.';
}

/**
 * One calm line for a guest without an account (Riverside's guest end screen,
 * StreamYard's "Create your own studio", Loom's "Made with Loom"): the
 * benefit, and a sign-up that already knows their name and, when they came
 * from their own invite email, their address. It never competes with Close,
 * waits until their upload is safe (signing up ends the guest sign-in), and a
 * dismissal is remembered. The host's referral code rides along, so the host
 * is credited; it is measured by the signed_up event's `via`, no new tracker.
 */
function GrowthLine({ sessionId }: { sessionId: string }) {
  const [hidden, setHidden] = useState(true);
  const [prefill, setPrefill] = useState<GuestPrefill | null>(null);
  const [going, setGoing] = useState(false);
  const router = useRouter();
  const { logout } = useAuth();
  useEffect(() => {
    let alive = true;
    try { setHidden(localStorage.getItem(GROWTH_HIDDEN) === '1'); } catch { setHidden(false); }
    void loadGuestPrefill(sessionId).then((p) => { if (alive) setPrefill(p); }).catch(() => undefined);
    return () => { alive = false; };
  }, [sessionId]);
  if (hidden) return null;
  const hide = () => {
    setHidden(true);
    try { localStorage.setItem(GROWTH_HIDDEN, '1'); } catch { /* private window: hidden for this visit only */ }
  };
  const signUp = async () => {
    setGoing(true);
    keepPrefill({ name: prefill?.name ?? '', email: prefill?.email ?? null });
    // The sign-up page is for people who are signed out: the guest sign-in ends here.
    await logout().catch(() => undefined);
    const q = new URLSearchParams({ from: 'guest-end', via: 'guest-end', ...(prefill?.ref ? { ref: prefill.ref } : {}) });
    router.push(`/signup?${q.toString()}`);
  };
  const first = prefill?.name?.trim().split(' ')[0];
  return (
    <p data-testid="end-growth" className="mt-6 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t border-[#E3E5E8] pt-4 text-[14px] text-[#4A4E55]">
      <span>Record your own show free, every guest in studio quality.</span>
      <button type="button" disabled={going} onClick={() => void signUp()} className={`rounded font-medium text-black underline underline-offset-2 disabled:opacity-60 ${FOCUS}`}>
        {first ? `Sign up as ${first}` : 'Make your own show with Cue'}
      </button>
      <button type="button" onClick={hide} aria-label="Hide this" className={`grid h-7 w-7 place-items-center rounded-full text-[#6B6F76] hover:bg-[#F6F7F8] hover:text-black ${FOCUS}`}><X size={14} /></button>
    </p>
  );
}

export function ShowEndScreen({ ended, sessionId, runsShow }: { ended: EndReason; sessionId: string; runsShow: boolean }) {
  const upload = useMyUpload();
  const { user } = useUserProfile();
  const busy = uploadInFlight(upload) || upload.phase === 'recording';
  const removed = ended === 'removed';
  const noAccount = !user || user.provider === 'guest';
  // Nothing behind it can be used any more: Tab stays on this screen, and there is nothing to close.
  const screen = useFocusScope<HTMLDivElement>(true, () => undefined, { trap: true, restore: false });
  return (
    <div ref={screen} role="dialog" aria-modal="true" aria-labelledby="show-ended-title" data-testid="show-ended" className="fixed inset-0 z-[100] flex items-center justify-center bg-white px-4 font-tape text-black">
      <div className={`w-full max-w-md p-8 text-center ${DIALOG}`}>
        <h1 id="show-ended-title" className="mb-2 font-tape-display text-[28px] font-medium leading-tight tracking-tight">{removed ? 'You were removed' : 'Thanks for joining'}</h1>
        <p className="mb-5 text-[15px] text-[#4A4E55]">{reasonLine(ended)}</p>
        {!removed && !runsShow && (
          <ul aria-label="What happens next" className="mb-5 space-y-1.5 rounded-[16px] bg-[#F6F7F8] px-4 py-3 text-left text-[14px]">
            <li>{busy ? 'Your recording is still uploading from this tab. Keep it open until it says saved.' : 'Your part of the recording is with the host.'}</li>
            <li>The host edits it and makes clips to share.</li>
            <li>When the episode or clips are out, the host shares them with you.</li>
          </ul>
        )}
        <p className="mb-6 flex justify-center empty:hidden"><MyUploadLine wrap /></p>
        <div className="flex flex-wrap justify-center gap-2">
          {runsShow && !removed && !noAccount && <Link href={`/dashboard/recap/${sessionId}`} className={BTN_SECONDARY}>See the recap</Link>}
          {busy
            ? <button type="button" disabled className={BTN_SECONDARY}>Close</button>
            : <Link href="/dashboard" className={BTN_PRIMARY}>Close</Link>}
        </div>
        {!removed && !runsShow && noAccount && !busy && <GrowthLine sessionId={sessionId} />}
      </div>
    </div>
  );
}
