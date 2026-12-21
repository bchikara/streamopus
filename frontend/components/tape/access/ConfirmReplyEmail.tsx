'use client';

import { useState } from 'react';
import { BTN_PRIMARY, DIALOG } from '../ui';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * Confirming an address for review reply emails (double opt-in). Pattern from
 * Mailchimp's and Substack's confirm pages: one card, one button, nothing
 * confirmed on page load, so a mail scanner opening the link confirms
 * nothing. The page says nothing about the work under review.
 */

type Phase = 'ask' | 'busy' | 'done' | 'gone';

export function ConfirmReplyEmail({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>('ask');
  const [note, setNote] = useState('');
  const confirm = async () => {
    setPhase('busy'); setNote('');
    try {
      const r = await fetch(`${API_BASE_URL}/api/access/review-email-confirm`, {
        method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
      });
      if (r.ok) { setPhase('done'); return; }
      if (r.status === 410) { setPhase('gone'); return; }
      setPhase('ask'); setNote('That did not work. Try again in a minute.');
    } catch (error) {
      logger.warn('Confirm reply email failed', error);
      setPhase('ask'); setNote('Cue could not be reached. Try again.');
    }
  };
  return (
    <main className="grid min-h-screen place-items-center bg-[#F6F7F8] px-4">
      <section className={`${DIALOG} w-full max-w-md p-6`} data-testid="confirm-reply-email">
        <h1 className="font-tape-display text-[24px] leading-tight text-black">
          {phase === 'done' ? 'Email confirmed' : phase === 'gone' ? 'This link has ended' : 'Confirm your email'}
        </h1>
        <p className="mt-2 text-[15px] text-[#4A4E55]">
          {phase === 'done'
            ? 'You will get an email when someone replies to your review comments. Every email has a link to stop them.'
            : phase === 'gone'
              ? 'It was used already or is more than a day old. Ask again from the review page.'
              : 'Get an email when someone replies to your comments on a review link. If you did not ask for this, close this page and nothing will be sent.'}
        </p>
        {(phase === 'ask' || phase === 'busy') && (
          <button type="button" onClick={() => void confirm()} disabled={phase === 'busy'} className={`${BTN_PRIMARY} mt-5 w-full`} data-testid="confirm-reply-email-button">
            {phase === 'busy' ? 'Confirming...' : 'Confirm my email'}
          </button>
        )}
        {note && <p role="status" className="mt-3 text-[14px] text-black">{note}</p>}
      </section>
    </main>
  );
}
