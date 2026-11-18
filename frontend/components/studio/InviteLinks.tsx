'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * The two ways in, as two links (StreamYard / Riverside pattern: the role is
 * decided by which link you send, not by a field the guest could edit). The
 * guest link seats people as guests; the producer link seats a producer.
 * There is deliberately no host link: hosting cannot be handed out by URL.
 *
 * Each link can be replaced ("New link", like Riverside's reset): the old one
 * stops working, people already in keep their seat. Removing someone bars
 * their account, but with the old guest link they could come back as a new
 * guest, so this is how the host keeps them out for good.
 */

interface Links { guest: string; producer: string }

type Which = 'guest' | 'producer';

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function toLinks(d: { guest: string; producer: string }): Links {
  const origin = window.location.origin;
  return { guest: `${origin}/join/${d.guest}`, producer: `${origin}/join/${d.producer}` };
}

function useInviteLinks(sessionId: string) {
  const [links, setLinks] = useState<Links | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/sessions/${sessionId}/invite-links`, { credentials: 'include', headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { guest: string; producer: string }) => { if (alive) setLinks(toLinks(d)); })
      .catch((e) => { logger.error('Invite links failed', e); if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [sessionId]);

  const reset = async (which: Which): Promise<boolean> => {
    try {
      const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/invite-links/reset`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ which }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setLinks(toLinks(await r.json()));
      return true;
    } catch (e) {
      logger.error('Invite link reset failed', e);
      return false;
    }
  };
  return { links, failed, reset };
}

function LinkRow({ label, hint, url, compact, onReset }: { label: string; hint: string; url: string | null; compact?: boolean; onReset: () => Promise<boolean> }) {
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [resetState, setResetState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const reset = async () => {
    setResetState('busy');
    const ok = await onReset();
    setConfirming(false);
    setResetState(ok ? 'done' : 'failed');
    if (ok) setTimeout(() => setResetState('idle'), 4000);
  };
  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the field is selectable as a fallback */
    }
  };
  return (
    <div className="text-left">
      <p className={`mb-1.5 text-black ${compact ? 'text-[13px]' : 'text-[14px]'}`}><span className="font-semibold">{label}</span>{!compact && <span className="text-[#4A4E55]"> · {hint}</span>}</p>
      <div className="flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-1 pl-4 pr-1">
        <input
          type="text"
          value={url ?? 'Making your link…'}
          readOnly
          onFocus={(e) => e.currentTarget.select()}
          aria-label={`${label} link`}
          className="min-w-0 flex-1 truncate bg-transparent text-[13px] text-[#4A4E55] outline-none"
        />
        <button
          type="button"
          onClick={copy}
          disabled={!url}
          className={`flex shrink-0 items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:opacity-50 ${copied ? 'bg-black text-white' : 'bg-[#C7F000] text-black'}`}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-4 text-[12px] text-[#4A4E55]" aria-live="polite">
        {confirming ? (
          <>
            <span>The old {label.toLowerCase()} link stops working. People already in stay in.</span>
            <button type="button" onClick={() => void reset()} disabled={resetState === 'busy'} className="rounded-full font-semibold text-black underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:opacity-50">
              {resetState === 'busy' ? 'Making…' : 'Make new link'}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="rounded-full font-medium underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">Cancel</button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => { setConfirming(true); setResetState('idle'); }} disabled={!url} className="flex items-center gap-1 rounded-full font-medium hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:opacity-50">
              <RefreshCw size={12} aria-hidden /> New link
            </button>
            {resetState === 'done' && <span className="text-black">New link ready. The old one no longer works.</span>}
            {resetState === 'failed' && <span role="alert" className="text-[#C42A14]">Could not make a new link. Try again.</span>}
          </>
        )}
      </div>
    </div>
  );
}

export function InviteLinks({ sessionId, compact }: { sessionId: string; compact?: boolean }) {
  const { links, failed, reset } = useInviteLinks(sessionId);
  if (failed) {
    return <p role="alert" className="text-[14px] text-[#C42A14]">Could not load your invite links. Close this and try again.</p>;
  }
  return (
    <div className={`text-left ${compact ? 'space-y-3' : 'space-y-4'}`}>
      <LinkRow label="Guests" hint="on camera, no account needed" url={links?.guest ?? null} compact={compact} onReset={() => reset('guest')} />
      <LinkRow label="Producer" hint="runs the show with you, off camera" url={links?.producer ?? null} compact={compact} onReset={() => reset('producer')} />
    </div>
  );
}
