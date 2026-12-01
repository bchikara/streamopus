'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle } from 'lucide-react';
import { FOCUS, ICON_BTN_SM } from '@/components/tape/ui';
import { buildSupportContext, type SupportChecks, type SupportPage, type SupportRole } from '@/lib/support/supportContext';
import { recentErrors } from '@/lib/support/recentErrors';
import { SupportPanel } from './SupportPanel';
import { useSupportChat } from './useSupportChat';

/**
 * Support chat for people stuck in the green room or the studio (Intercom /
 * Crisp messenger; Riverside's "Chat with us" in its lobby). Mount one
 * <SupportChat> per screen; anything else on that screen (the "How to
 * connect" help sheet, a menu item) opens it with openSupportChat(). A link
 * with ?support=open (the team's reply email) opens it on arrival.
 */

const OPEN_EVENT = 'cue:support-chat-open';

/** Opens the support chat mounted on this page. Safe to call when none is mounted (nothing happens). */
export function openSupportChat(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_EVENT));
}

export interface SupportChatProps {
  page: SupportPage;
  sessionId?: string;
  role?: SupportRole | null;
  /** What this screen already measured (camera, mic, headphones, upload speed, permission). */
  checks?: SupportChecks;
  /** 'link': quiet text button like "Need help?"; 'icon': round outlined icon; 'none': opened only by openSupportChat(). */
  trigger?: 'link' | 'icon' | 'none';
}

function Trigger({ kind, unread, onOpen }: { kind: 'link' | 'icon'; unread: number; onOpen: () => void }) {
  const dot = unread > 0 && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-[1.5px] border-black bg-[#C7F000]" aria-hidden="true" />;
  const label = unread > 0 ? 'Chat with support, new reply' : 'Chat with support';
  if (kind === 'icon') {
    return (
      <button type="button" onClick={onOpen} aria-label={label} title="Chat with support"
        className={`relative ${ICON_BTN_SM}`}>
        <MessageCircle size={17} aria-hidden="true" />{dot}
      </button>
    );
  }
  return (
    <button type="button" onClick={onOpen} aria-label={label}
      className={`relative flex min-h-11 shrink-0 items-center gap-1.5 rounded text-[15px] text-[#4A4E55] transition-colors hover:text-black ${FOCUS}`}>
      <span className="relative"><MessageCircle className="h-4 w-4" aria-hidden="true" />{dot}</span>
      <span className="max-sm:hidden">Chat with support</span>
    </button>
  );
}

export function SupportChat({ page, sessionId, role, checks, trigger = 'link' }: SupportChatProps) {
  const [open, setOpen] = useState(false);
  const chat = useSupportChat(open);
  const { markSeen } = chat;

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, onOpen);
    if (new URLSearchParams(window.location.search).get('support') === 'open') setOpen(true);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);
  useEffect(() => { if (open) markSeen(); }, [open, markSeen]);

  // Callers pass a fresh checks object each render (the green room re-renders with the mic meter): compare by value.
  const checksKey = JSON.stringify(checks ?? null);
  // Built on the client only (the panel renders after a click), from what the browser says right now.
  const context = useMemo(() => {
    const measured = JSON.parse(checksKey) as SupportChecks | null;
    if (!open || typeof navigator === 'undefined') return null;
    return buildSupportContext({
      facts: {
        userAgent: navigator.userAgent,
        touchPoints: navigator.maxTouchPoints,
        screen: { width: window.screen.width, height: window.screen.height },
        language: navigator.language,
        online: navigator.onLine,
      },
      page, sessionId, role, checks: measured ?? undefined, errors: recentErrors(),
    });
  }, [open, page, sessionId, role, checksKey]);

  return (
    <>
      {trigger !== 'none' && <Trigger kind={trigger} unread={chat.unread} onOpen={() => setOpen(true)} />}
      {/* Portalled: top bars are their own stacking context (z-20), which would trap the panel under the stage. */}
      {open && context && createPortal(<SupportPanel chat={chat} context={context} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}
