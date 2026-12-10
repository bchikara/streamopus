'use client';

import Link from 'next/link';
import { LifeBuoy } from 'lucide-react';
import { useAuth } from '@/contexts/auth';
import { FOCUS } from '@/components/tape/ui';
import type { SupportPage } from '@/lib/support/supportContext';
import { SupportChat, openSupportChat } from './SupportChat';

/**
 * "Talk to a person" on every help surface (prod-human-support): one click to
 * a human on the Cue team, no bot or help-centre wall in front (Help Scout
 * Beacon's "Talk to us" next to the answers; Linear's "Contact us" in its help
 * menu). Signed in, it opens the support chat on this page (it mounts one, and
 * if the page already has one, that one opens: SupportChat opens only its
 * first instance). Signed out it goes to /contact, whose form a person reads.
 */

export function TalkToPerson({ page = 'other', variant = 'link', className = '' }: { page?: SupportPage; variant?: 'link' | 'button'; className?: string }) {
  const { isAuthenticated } = useAuth();
  const look = variant === 'button'
    ? `inline-flex items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] font-medium text-black hover:bg-[#F6F7F8] ${FOCUS}`
    : `inline-flex items-center gap-1.5 rounded font-medium text-black underline underline-offset-2 ${FOCUS}`;
  if (!isAuthenticated) {
    return <Link href="/contact" data-testid="talk-to-person" className={`${look} ${className}`}><LifeBuoy size={14} aria-hidden /> Talk to a person</Link>;
  }
  return (
    <>
      <button type="button" data-testid="talk-to-person" onClick={openSupportChat} className={`${look} ${className}`}><LifeBuoy size={14} aria-hidden /> Talk to a person</button>
      <SupportChat page={page} trigger="none" />
    </>
  );
}
