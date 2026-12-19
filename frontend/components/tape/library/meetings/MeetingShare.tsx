'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, Share2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, MENU } from '../../ui';

/**
 * Share a meeting with a teammate by link (Linear/Notion "Copy link" popover
 * pattern; no email is sent). The host turns the link on, copies it and sends
 * it however they like; a teammate who opens it while signed in can read the
 * notes and transcript and tick action items, and the meeting shows up in
 * their Meetings and in Ask. Turning the link off stops new people; the list
 * below removes someone already in.
 */

interface ShareState { link: string | null; people: Array<{ userId: string; name: string }>; allowed: boolean; lockedLine: string }

/** `allowed` false: the workspace's meeting rules turned sharing by link off (Zoom-style locked setting: say who decided, offer nothing). */
function pickShare(r: unknown): ShareState | null {
  const b = r as { share?: Omit<ShareState, 'allowed' | 'lockedLine'>; allowed?: boolean; message?: string };
  const s = b.share;
  return s && Array.isArray(s.people) ? { ...s, allowed: b.allowed !== false, lockedLine: b.message ?? '' } : null;
}

function useShare(meetingId: string, open: boolean) {
  const [share, setShare] = useState<ShareState | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void api.get<unknown>(`/api/meetings/${meetingId}/share`).then((r) => {
      if (!alive) return;
      const s = pickShare(r);
      if (s) setShare(s); else setError('Could not load sharing. Try again.');
    });
    return () => { alive = false; };
  }, [meetingId, open]);
  const run = async (p: Promise<unknown>) => {
    setError('');
    const s = pickShare(await p);
    if (s) setShare(s); else setError('That did not go through. Try again.');
  };
  return {
    share, error,
    turnOn: () => run(api.post(`/api/meetings/${meetingId}/share`)),
    turnOff: () => run(api.delete(`/api/meetings/${meetingId}/share`)),
    remove: (userId: string) => run(api.delete(`/api/meetings/${meetingId}/share/${userId}`)),
  };
}

function LinkRow({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const full = typeof window === 'undefined' ? path : `${window.location.origin}${path}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(full); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <div className="flex items-center gap-2">
      <input readOnly value={full} aria-label="Share link" data-testid="meeting-share-link" onFocus={(e) => e.target.select()}
        className="min-w-0 flex-1 rounded-[10px] border-[1.5px] border-[#E3E5E8] bg-[#F6F7F8] px-2.5 py-1.5 text-[13px] text-[#4A4E55] outline-none" />
      <button type="button" onClick={() => void copy()} className={BTN_PRIMARY_SM}>
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function Panel({ meetingId }: { meetingId: string }) {
  const { share, error, turnOn, turnOff, remove } = useShare(meetingId, true);
  if (!share) return <p className="p-2 text-[14px] text-[#4A4E55]">{error || 'Loading…'}</p>;
  return (
    <div className="space-y-3 p-2">
      <p className="text-[14px] text-[#4A4E55]">Teammates with a Cue account who open the link can read the notes and transcript and tick action items. Nothing is emailed.</p>
      {!share.allowed
        ? <p className="text-[14px]" data-testid="meeting-share-locked">{share.lockedLine || 'An admin turned sharing meetings by link off in this workspace.'}</p>
        : share.link
        ? (
          <>
            <LinkRow path={share.link} />
            <button type="button" onClick={() => void turnOff()} className={`text-[13px] text-[#4A4E55] underline underline-offset-2 hover:text-black ${FOCUS}`}>Turn the link off</button>
          </>
        )
        : <button type="button" onClick={() => void turnOn()} className={BTN_PRIMARY_SM} data-testid="meeting-share-on"><Link2 size={14} aria-hidden /> Make a link</button>}
      {share.people.length > 0 && (
        <div>
          <p className="text-[13px] font-semibold">Shared with</p>
          <ul className="mt-1 space-y-1">
            {share.people.map((p) => (
              <li key={p.userId} className="flex items-center justify-between gap-2 text-[14px]">
                <span className="truncate">{p.name}</span>
                <button type="button" onClick={() => void remove(p.userId)} aria-label={`Remove ${p.name}`}
                  className={`grid h-7 w-7 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={14} aria-hidden /></button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p role="status" className="text-[13px] text-[#4A4E55]">{error}</p>}
    </div>
  );
}

export function MeetingShare({ meetingId }: { meetingId: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className={BTN_SECONDARY} data-testid="meeting-share">
        <Share2 size={15} aria-hidden /> Share
      </button>
      {open && (
        <div role="dialog" aria-label="Share this meeting" className={`${MENU} absolute right-0 z-30 mt-2 w-[min(380px,calc(100vw-32px))]`}>
          <Panel meetingId={meetingId} />
        </div>
      )}
    </div>
  );
}
