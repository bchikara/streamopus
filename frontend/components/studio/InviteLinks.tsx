'use client';

import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * The two ways in, as two links (StreamYard / Riverside pattern: the role is
 * decided by which link you send, not by a field the guest could edit). The
 * guest link seats people as guests; the producer link seats a producer.
 * There is deliberately no host link: hosting cannot be handed out by URL.
 */

interface Links { guest: string; producer: string }

function useInviteLinks(sessionId: string): { links: Links | null; failed: boolean } {
  const [links, setLinks] = useState<Links | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const token = localStorage.getItem('token');
    fetch(`${API_BASE_URL}/api/sessions/${sessionId}/invite-links`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { guest: string; producer: string }) => {
        if (!alive) return;
        const origin = window.location.origin;
        setLinks({ guest: `${origin}/join/${d.guest}`, producer: `${origin}/join/${d.producer}` });
      })
      .catch((e) => { logger.error('Invite links failed', e); if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [sessionId]);
  return { links, failed };
}

function LinkRow({ label, hint, url, compact }: { label: string; hint: string; url: string | null; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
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
    </div>
  );
}

export function InviteLinks({ sessionId, compact }: { sessionId: string; compact?: boolean }) {
  const { links, failed } = useInviteLinks(sessionId);
  if (failed) {
    return <p role="alert" className="text-[14px] text-[#C42A14]">Could not load your invite links. Close this and try again.</p>;
  }
  return (
    <div className={`text-left ${compact ? 'space-y-3' : 'space-y-4'}`}>
      <LinkRow label="Guests" hint="on camera, no account needed" url={links?.guest ?? null} compact={compact} />
      <LinkRow label="Producer" hint="runs the show with you, off camera" url={links?.producer ?? null} compact={compact} />
    </div>
  );
}
