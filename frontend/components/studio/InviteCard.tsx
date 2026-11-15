'use client';
import { UserPlus, X } from 'lucide-react';
import { InviteLinks } from '@/components/studio/InviteLinks';
import { InviteBody } from '@/components/tape/invite/InviteSheet';
import { useSession } from '@/contexts/SessionContext';

interface InviteCardProps {
  sessionId: string;
  onClose: () => void;
}

/**
 * The seat next to you while nobody has joined (Meet's "Your meeting's
 * ready", Riverside's invite step): invite by email as guest or producer,
 * copy a ready message or a link, see who is invited, and what happens when
 * they arrive. Same controls as the invite panel everywhere else. Closing it
 * gives the stage back until someone joins.
 */
export function InviteCard({ sessionId, onClose }: InviteCardProps) {
  const { sessions } = useSession();
  const session = sessions.find((s) => s.id === sessionId);
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-y-auto rounded-[28px] bg-[#F6F7F8] p-4 sm:p-6">
      <div className="relative my-auto w-full max-w-[560px] rounded-[24px] border-2 border-black bg-white p-5 text-left text-black shadow-[0_4px_0_0_#000] sm:p-6">
        <button type="button" onClick={onClose} aria-label="Hide" title="Hide until someone joins" className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
          <X size={16} />
        </button>
        <div className="mb-5 flex items-center gap-3 pr-8">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-black bg-[#C7F000]"><UserPlus size={20} /></span>
          <div className="min-w-0">
            <h2 className="font-tape-display text-[24px] font-medium leading-tight">Invite people</h2>
            <p className="text-[14px] text-[#4A4E55]">They join from the browser. No download, no account.</p>
          </div>
        </div>
        {session ? <InviteBody session={session} /> : <InviteLinks sessionId={sessionId} compact />}
        <p className="mt-5 border-t border-[#E3E5E8] pt-4 text-[13px] leading-snug text-[#4A4E55]">
          When someone opens the link they check their camera and mic, then wait backstage. You see them in People and bring them on when you are ready.
        </p>
      </div>
    </div>
  );
}
