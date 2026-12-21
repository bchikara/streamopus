'use client';

import { useState } from 'react';
import { BTN_PRIMARY, DIALOG } from '../ui';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * Confirming an address for review reply emails (double opt-in), or refusing
 * them for good ("Didn't ask for this? Stop these emails"). Pattern from
 * Mailchimp's and Substack's confirm and unsubscribe pages: one card, one
 * button, nothing done on page load, so a mail scanner opening the link
 * changes nothing. The page says nothing about the work under review.
 */

type Phase = 'ask' | 'busy' | 'done' | 'gone';
type Mode = 'confirm' | 'stop';

const COPY: Record<Mode, Record<Phase | 'button' | 'busyLabel', string>> = {
  confirm: {
    ask: 'Get an email when someone replies to your comments on a review link. If you did not ask for this, close this page and nothing will be sent.',
    busy: 'Get an email when someone replies to your comments on a review link.',
    done: 'You will get an email when someone replies to your review comments. Every email has a link to stop them.',
    gone: 'It was used already or is more than a day old. Ask again from the review page.',
    button: 'Confirm my email', busyLabel: 'Confirming...',
  },
  stop: {
    ask: 'Someone typed this address on a Cue review page. Stop and Cue will never send it another confirmation email for review replies.',
    busy: 'Stopping these emails.',
    done: 'Done. Cue will not send this address review reply emails or confirmations again.',
    gone: 'This link is not one Cue sent. Nothing was changed.',
    button: 'Stop these emails', busyLabel: 'Stopping...',
  },
};

const TITLES: Record<Mode, Record<Phase, string>> = {
  confirm: { ask: 'Confirm your email', busy: 'Confirm your email', done: 'Email confirmed', gone: 'This link has ended' },
  stop: { ask: 'Stop these emails', busy: 'Stop these emails', done: 'Emails stopped', gone: 'Link not recognised' },
};

export function ConfirmReplyEmail({ token, mode = 'confirm' }: { token: string; mode?: Mode }) {
  const [phase, setPhase] = useState<Phase>('ask');
  const [note, setNote] = useState('');
  const send = async () => {
    setPhase('busy'); setNote('');
    try {
      const r = await fetch(`${API_BASE_URL}/api/access/review-email-${mode}`, {
        method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
      });
      if (r.ok) { setPhase('done'); return; }
      if (r.status === 410 || r.status === 404) { setPhase('gone'); return; }
      setPhase('ask'); setNote('That did not work. Try again in a minute.');
    } catch (error) {
      logger.warn('Review reply email link failed', error);
      setPhase('ask'); setNote('Cue could not be reached. Try again.');
    }
  };
  const copy = COPY[mode];
  return (
    <main className="grid min-h-screen place-items-center bg-[#F6F7F8] px-4">
      <section className={`${DIALOG} w-full max-w-md p-6`} data-testid={`${mode}-reply-email`}>
        <h1 className="font-tape-display text-[24px] leading-tight text-black">{TITLES[mode][phase]}</h1>
        <p className="mt-2 text-[15px] text-[#4A4E55]">{copy[phase]}</p>
        {(phase === 'ask' || phase === 'busy') && (
          <button type="button" onClick={() => void send()} disabled={phase === 'busy'} className={`${BTN_PRIMARY} mt-5 w-full`} data-testid={`${mode}-reply-email-button`}>
            {phase === 'busy' ? copy.busyLabel : copy.button}
          </button>
        )}
        {note && <p role="status" className="mt-3 text-[14px] text-black">{note}</p>}
      </section>
    </main>
  );
}
