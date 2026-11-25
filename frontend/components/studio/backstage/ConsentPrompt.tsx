'use client';

import { useEffect, useState } from 'react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import { fetchConsent, sendConsent, type ConsentNotice } from '@/lib/studio/consent';

/**
 * Recording consent, asked once per session before a guest is recorded
 * (backend utils/recordingConsent.ts). Zoom's "This meeting is being
 * recorded" notice and Riverside's guest notice are the reference: one line,
 * Continue or step away, never a full-screen block. It sits where the
 * "You're backstage" card sits, because the guest is still backstage until
 * they press "Join the stage".
 */

interface Props {
  sessionId: string;
  /** The host asked them onto the stage (they are still backstage); false when they are on stage without a record. */
  asked: boolean;
}

export function ConsentPrompt({ sessionId, asked }: Props) {
  const [notice, setNotice] = useState<ConsentNotice | null>(null);
  const [busy, setBusy] = useState<'agree' | 'decline' | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { void fetchConsent(sessionId).then(setNotice); }, [sessionId]);

  const answer = async (agree: boolean) => {
    setBusy(agree ? 'agree' : 'decline');
    setFailed(false);
    const ok = await sendConsent(sessionId, agree, 'stage');
    // The stage state from the server moves them; nothing to do here on success.
    if (!ok) setFailed(true);
    setBusy(null);
  };

  const host = notice?.hostName?.trim() || 'The host';
  return (
    <div role="dialog" aria-modal="false" aria-labelledby="consent-title" data-testid="recording-consent" className="absolute left-1/2 top-4 z-30 w-[min(560px,calc(100%-2rem))] -translate-x-1/2 rounded-[20px] border-2 border-black bg-white px-5 py-4 shadow-[0_4px_0_0_#000]">
      <p id="consent-title" className="font-tape-display text-[20px] font-medium leading-tight text-black">
        {asked ? `${host} wants you on stage` : 'Before you are recorded'}
      </p>
      <p className="mt-1 text-[14px] leading-relaxed text-[#4A4E55]">
        {notice?.text ?? 'This show is recorded. By joining the stage you agree to be recorded and to the host’s use of the recording.'}
        {notice?.termsUrl && <> <a href={notice.termsUrl} target="_blank" rel="noopener noreferrer" className={`text-black underline underline-offset-2 ${FOCUS}`}>{host}’s terms</a></>}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void answer(true)} disabled={busy !== null} className={BTN_PRIMARY_SM}>
          {busy === 'agree' ? 'Joining…' : 'Join the stage'}
        </button>
        {asked && (
          <button type="button" onClick={() => void answer(false)} disabled={busy !== null} className={BTN_SECONDARY}>
            Stay backstage
          </button>
        )}
      </div>
      {failed && <p role="status" className="mt-2 text-[13px] text-[#4A4E55]">That didn’t go through. Try again.</p>}
    </div>
  );
}
