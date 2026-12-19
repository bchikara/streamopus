'use client';

import { useCallback, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '@/contexts/auth';
import { BTN_PRIMARY_SM, FOCUS, INPUT } from '../../ui';
import type { Result, SudoReason } from '@/lib/developer/api';

/**
 * Sudo mode before a secret is made (a new or rolled API key, a new webhook
 * endpoint or signing secret). GitHub's sudo mode: the action is tried
 * first; only when the server says so does the same place ask for the
 * password, in line, never a separate page or a modal over the dialog; once
 * confirmed, Cue does not ask again for 10 minutes. Stripe asks the same way
 * before revealing a live secret key. Accounts without a password (Google or
 * GitHub only) cannot type one, so they are offered a fresh sign-in, the way
 * Google's "Verify it's you" does. The server enforces it
 * (backend middleware/requireSudo.ts); this only reacts to its answer.
 */

export interface Sudo {
  need: SudoReason | null;
  password: string;
  setPassword: (v: string) => void;
  /** Runs a call that may need sudo: sends the typed password, and on a sudo refusal shows the prompt instead of an error. */
  run: <T>(call: (password?: string) => Promise<Result<T>>) => Promise<Result<T> | null>;
  reset: () => void;
}

export function useSudo(): Sudo {
  const [need, setNeed] = useState<SudoReason | null>(null);
  const [password, setPassword] = useState('');
  const reset = useCallback(() => { setNeed(null); setPassword(''); }, []);
  const run = useCallback(async <T,>(call: (password?: string) => Promise<Result<T>>): Promise<Result<T> | null> => {
    const r = await call(password || undefined);
    if (!r.ok && r.reauth) {
      setNeed(r.reauth);
      if (r.reauth === 'password') setPassword('');
      return null;
    }
    reset();
    return r;
  }, [password, reset]);
  return { need, password, setPassword, run, reset };
}

/**
 * The prompt, in place. `onConfirm` adds a Confirm button for rows that have
 * no form of their own; inside a form the form's own submit sends it again.
 */
export function ConfirmIdentity({ sudo, onConfirm, busy, back = '/dashboard/settings?s=developer', what = 'To make a secret' }: { sudo: Sudo; onConfirm?: () => void; busy?: boolean; back?: string; what?: string }) {
  const { logout } = useAuth();
  if (!sudo.need) return null;
  if (sudo.need === 'recent-sign-in') {
    const again = () => void logout().then(() => window.location.assign(`/signin?redirect=${encodeURIComponent(back)}`));
    return (
      <p role="alert" className="flex flex-wrap items-center gap-x-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2.5 text-[14px] text-[#4A4E55]" data-testid="sudo-sign-in">
        <ShieldCheck size={16} aria-hidden className="shrink-0 text-black" />
        {what}, sign in again first, then come back within 10 minutes.
        <button type="button" onClick={again} className={`font-semibold text-black underline ${FOCUS}`}>Sign in again</button>
      </p>
    );
  }
  return (
    <div className="space-y-1.5 rounded-[12px] bg-[#F6F7F8] px-3 py-3" data-testid="sudo-password">
      <label className="block space-y-1.5">
        <span className="flex items-center gap-1.5 text-[14px] font-medium"><ShieldCheck size={16} aria-hidden />Confirm it is you</span>
        <span className="block text-[13px] text-[#4A4E55]">Enter your password. Cue will not ask again for 10 minutes.</span>
        <input
          type="password" autoComplete="current-password" autoFocus required className={INPUT} value={sudo.password}
          onChange={(e) => sudo.setPassword(e.target.value)}
          onKeyDown={(e) => { if (onConfirm && e.key === 'Enter') { e.preventDefault(); onConfirm(); } }}
        />
      </label>
      {sudo.need === 'password' && <p role="alert" className="text-[13px] text-[#FF3B1F]">That password is not right.</p>}
      {onConfirm && <button type="button" className={BTN_PRIMARY_SM} disabled={busy || !sudo.password} onClick={onConfirm}>Confirm</button>}
    </div>
  );
}
