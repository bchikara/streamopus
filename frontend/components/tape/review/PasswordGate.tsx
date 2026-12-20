'use client';

import { useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { isFailure, unlockReview } from '@/lib/review/api';
import { tapeFontVars } from '../fonts';
import { BTN_PRIMARY, INPUT } from '../ui';

/**
 * A review link with a password (tracker collab-link-password). Frame.io's
 * passphrase page and Vimeo's private review link: one calm card with one
 * field before anything of the review shows, no title, no player. A wrong
 * password says so on one line under the field; nothing counts down or
 * blocks beyond what the server's rate limit answers.
 */

export function PasswordGate({ token, onOpen }: { token: string; onOpen: () => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value || busy) return;
    setBusy(true);
    const r = await unlockReview(token, value);
    setBusy(false);
    if (isFailure(r)) { setProblem(r.error); return; }
    setProblem('');
    onOpen();
  };
  return (
    <div className={`${tapeFontVars} min-h-dvh bg-white font-tape text-black antialiased`}>
      <form onSubmit={(e) => void submit(e)} data-testid="review-password" className="mx-auto mt-24 max-w-[420px] space-y-4 rounded-[20px] border-2 border-black p-6 shadow-[0_4px_0_0_#000] max-sm:mx-4">
        <div className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-[#F6F7F8]" aria-hidden><Lock size={16} /></span>
          <h1 className="font-tape-display text-[22px] font-medium tracking-[-0.02em]">This review has a password</h1>
        </div>
        <p className="text-[14px] text-[#4A4E55]">Ask whoever sent the link for it.</p>
        <input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoFocus autoComplete="off" maxLength={128} aria-label="Password" placeholder="Password" data-testid="review-password-input" className={INPUT} />
        {problem && <p role="status" className="text-[13px] text-[#C42A14]">{problem}</p>}
        <button type="submit" disabled={!value || busy} data-testid="review-password-open" className={`${BTN_PRIMARY} w-full`}>{busy ? 'Checking…' : 'Open the review'}</button>
      </form>
    </div>
  );
}
