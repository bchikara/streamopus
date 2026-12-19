'use client';

import { useState } from 'react';
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/tape/ui';
import { logger } from '@/lib/logger';

/**
 * Join-page answers for a browser already signed in as someone with a seat
 * (Riverside / Meet: the host opening their own guest link is told to use a
 * private window instead of being switched), and the producer link's sign-in
 * gate (Riverside producers join with an account; guests keep name-only).
 */

interface CrewProps {
  role: 'host' | 'producer';
  name: string;
  /** Goes to their own seat in the studio. */
  onJoinAsSelf: () => void;
}

export function AlreadyOnShow({ role, name, onJoinAsSelf }: CrewProps) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch (e) {
      logger.warn('Copy join link failed', { error: String(e) });
    }
  };
  const seat = role === 'host' ? 'the host of this show' : 'a producer on this show';
  return (
    <div className="mt-6 space-y-3">
      <p className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px]">
        You&apos;re signed in as <span className="font-semibold">{name}</span>, {seat}. To join as a guest too, open this link in a private window or another browser.
      </p>
      <button type="button" onClick={() => void copy()} className={`${BTN_PRIMARY} h-12 w-full`}>{copied ? 'Link copied' : 'Copy link'}</button>
      <button type="button" onClick={onJoinAsSelf} className={`${BTN_SECONDARY} min-h-11 w-full`}>
        <span className="truncate">Join as {name} instead</span>
      </button>
    </div>
  );
}

interface ProducerGateProps {
  /** Signed in as an account-free guest by an earlier join; null when signed out. */
  guestName: string | null;
  onSignIn: () => void;
}

export function ProducerSignIn({ guestName, onSignIn }: ProducerGateProps) {
  return (
    <div className="mt-6 space-y-3">
      <p className="text-[14px] text-[#4A4E55]">
        {guestName ? <>You&apos;re here as {guestName}, a guest without an account. </> : null}
        Producers need a Cue account. Sign in and this link brings you back here.
      </p>
      <button type="button" onClick={onSignIn} className={`${BTN_PRIMARY} h-12 w-full`}>Sign in to join as producer</button>
    </div>
  );
}

/**
 * The meeting is at its plan's size (backend services/billing/meetingSeats.ts).
 * Zoom's and Meet's "this meeting is full": one calm line on the same card, no
 * error colour and no plan talk (that is the host's business, told in their
 * room), and a way to try again once someone leaves.
 */
export function MeetingFull({ onRetry, busy }: { onRetry: () => void; busy: boolean }) {
  return (
    <div className="py-4 text-center" data-testid="join-meeting-full" role="status">
      <h1 className="font-tape-display text-[24px] font-medium leading-tight">This meeting is full</h1>
      <p className="mt-2 text-[14px] text-[#4A4E55]">You can try again when someone leaves.</p>
      <button type="button" onClick={onRetry} disabled={busy} className={`mt-5 min-h-11 ${BTN_SECONDARY}`}>{busy ? 'Trying…' : 'Try again'}</button>
    </div>
  );
}
