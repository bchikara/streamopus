'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, TimerReset, Unplug } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY } from '../ui';
import { healthLine, needsAttention, type AccountHealth } from '@/lib/social/healthWords';
import { startReconnect } from '@/lib/social/socialApi';
import { PlatformMark } from './PlatformMark';

/**
 * Publishing accounts that need the person, on top of Publish > Posts.
 * References: Buffer (a disconnected channel puts one banner on the queue
 * with a Reconnect button; the queue pauses, nothing is dropped) and Later
 * (a per-profile Reconnect, warned days before a connection expires). One
 * calm row per affected account, never a modal, no error codes or retry
 * counts; nothing at all when every account is fine. Reconnect is one click:
 * the platform's sign-in, then back to Publish (?s=reconnected), where the
 * resolved line shows once.
 */

function HealthRow({ a, highlighted }: { a: AccountHealth; highlighted: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView({ block: 'center' });
  }, [highlighted]);
  const go = async () => {
    setBusy(true); setProblem('');
    const r = await startReconnect(a.platform);
    if (!r.ok) { setBusy(false); setProblem(r.message); }
  };
  const stopped = a.state === 'reconnect';
  const Icon = stopped ? Unplug : TimerReset;
  return (
    <li ref={ref} data-testid={`health-row-${a.id}`} data-state={a.state} data-highlighted={highlighted ? 'true' : undefined}
      className={`flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-[#F6F7F8] px-4 py-3 ${highlighted ? 'ring-2 ring-black' : ''}`}>
      <span className="flex min-w-0 max-w-[640px] items-start gap-3">
        <span className="relative shrink-0">
          <PlatformMark platform={a.platform} size={32} />
          <Icon size={14} aria-hidden className="absolute -bottom-1 -right-1 rounded-full bg-white p-[1px] text-black" />
        </span>
        <span className="min-w-0 text-[15px]">
          <span className="block text-[13px] font-medium text-[#4A4E55]">{a.name}</span>
          <span className="block">{healthLine(a)}</span>
          {problem && <span role="alert" className="mt-1 block text-[14px] text-[#C42A14]">{problem}</span>}
        </span>
      </span>
      <button type="button" onClick={() => { void go(); }} disabled={busy} data-testid={`reconnect-${a.id}`} className={stopped ? BTN_PRIMARY_SM : BTN_SECONDARY}>
        {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}{stopped ? 'Reconnect' : 'Reconnect now'}
      </button>
    </li>
  );
}

/** The line after coming back from a reconnect; shown once. */
export function ReconnectedNote({ ok, text }: { ok: boolean; text: string }) {
  return (
    <p role={ok ? 'status' : 'alert'} data-testid="health-resolved" data-ok={ok ? 'true' : 'false'}
      className="flex items-start gap-2 rounded-[16px] bg-[#F6F7F8] px-4 py-3 text-[15px]">
      {ok && <CheckCircle2 size={18} aria-hidden className="mt-0.5 shrink-0" />}
      <span className={ok ? '' : 'text-[#C42A14]'}>{text}</span>
    </p>
  );
}

export function AccountHealthBanner({ accounts, highlightId }: { accounts: AccountHealth[] | null; highlightId?: string | null }) {
  const rows = needsAttention(accounts ?? []);
  if (!rows.length) return null;
  return (
    <section aria-label="Accounts that need you" data-testid="health-banner" className="mb-6">
      <ul className="space-y-2">{rows.map((a) => <HealthRow key={a.id} a={a} highlighted={a.id === highlightId} />)}</ul>
    </section>
  );
}
