'use client';

import { AlertCircle, CloudOff, RotateCw } from 'lucide-react';
import type { LoadError } from '@/lib/net/loadError';
import { BTN_SECONDARY } from '../ui';

/**
 * A load that did not work, said in place of the content with a Try again
 * that loads again without reloading the page (Stripe and Vercel dashboards
 * put the retry where the table would be). Calm: dark text, one small icon;
 * no red panel. When Cue cannot be reached the app-wide banner already says
 * so, so this stays muted and promises to fill in by itself. It never blames
 * the person's link or account for a server problem and never says "reload".
 */

export interface LoadFailedProps {
  error: LoadError;
  /** What failed to load, read after "Couldn't load": "your setups". */
  what: string;
  onRetry?: () => void;
  /** Smaller, for side panels and sheets. */
  compact?: boolean;
  /** Override the "missing" line (a deleted session, a removed setup). */
  missing?: string;
  className?: string;
}

function detail(error: LoadError): string {
  switch (error.kind) {
    case 'offline': return 'Cue can’t be reached right now. This fills in when it’s back.';
    case 'timeout': return 'It’s taking longer than it should.';
    case 'denied': return 'This belongs to another account.';
    case 'signed-out': return 'Your sign-in ended. Taking you to sign in.';
    default: return 'Something went wrong on our side.';
  }
}

export function LoadFailed({ error, what, onRetry, compact, missing, className = '' }: LoadFailedProps) {
  if (error.kind === 'missing' && missing) {
    return <p role="status" className={`text-[15px] text-[#4A4E55] ${className}`}>{missing}</p>;
  }
  const offline = error.kind === 'offline';
  const Icon = offline ? CloudOff : AlertCircle;
  const canRetry = onRetry && error.kind !== 'signed-out' && error.kind !== 'denied';
  return (
    <div role={offline ? 'status' : 'alert'} className={`flex h-fit flex-wrap items-center gap-x-4 gap-y-3 rounded-[16px] ${offline ? 'bg-[#F6F7F8]' : 'border-[1.5px] border-[#E3E5E8] bg-white'} ${compact ? 'p-3' : 'p-4 sm:px-5'} motion-safe:animate-[cue-appear_200ms_ease-out_both] ${className}`}>
      <Icon size={compact ? 16 : 18} aria-hidden className={`shrink-0 ${offline ? 'text-[#6B6F76]' : 'text-[#C42A14]'}`} />
      <div className="min-w-0 flex-1">
        <p className={`${compact ? 'text-[14px]' : 'text-[15px]'} font-medium text-black`}>Couldn’t load {what}.</p>
        <p className={`${compact ? 'text-[13px]' : 'text-[14px]'} text-[#6B6F76]`}>{detail(error)}</p>
      </div>
      {canRetry && <button type="button" onClick={onRetry} className={`shrink-0 ${BTN_SECONDARY}`}><RotateCw size={14} aria-hidden /> Try again</button>}
    </div>
  );
}
