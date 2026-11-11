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

function LinkRow({ label, hint, url }: { label: string; hint: string; url: string | null }) {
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
    <div className="rounded-cue-lg border border-white/[0.06] bg-cue-raised p-3 text-left">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium text-cue-text">{label}</p>
        <p className="text-xs text-cue-faint">{hint}</p>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={url ?? 'Making your link…'}
          readOnly
          onFocus={(e) => e.currentTarget.select()}
          aria-label={`${label} link`}
          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-cue-muted outline-none"
        />
        <button
          type="button"
          onClick={copy}
          disabled={!url}
          className="flex shrink-0 items-center gap-2 rounded-cue bg-cue-lime px-4 py-2 text-sm font-semibold text-cue-ink transition-[filter] hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 disabled:opacity-50"
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

export function InviteLinks({ sessionId }: { sessionId: string }) {
  const { links, failed } = useInviteLinks(sessionId);
  if (failed) {
    return <p role="alert" className="text-sm text-cue-danger">Could not load your invite links. Close this and try again.</p>;
  }
  return (
    <div className="space-y-3">
      <LinkRow label="Guests" hint="On camera, no account needed" url={links?.guest ?? null} />
      <LinkRow label="Producer" hint="Runs the show with you" url={links?.producer ?? null} />
    </div>
  );
}
