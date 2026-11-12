'use client';
import { UserPlus, X } from 'lucide-react';
import { InviteLinks } from '@/components/studio/InviteLinks';

interface InviteCardProps {
  sessionId: string;
  onClose: () => void;
}

/**
 * The empty seat next to you while nobody has joined: a quiet dashed tile with
 * the two links, not a second invite dialog. Closing it gives the stage back.
 */
export function InviteCard({ sessionId, onClose }: InviteCardProps) {
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[28px] bg-[#F6F7F8] p-6">
      <button type="button" onClick={onClose} aria-label="Hide" title="Hide until someone joins" className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-[#4A4E55] hover:bg-black/5 hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
        <X size={16} />
      </button>
      <div className="w-full max-w-[360px] text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full border-[1.5px] border-dashed border-black/30 text-black/40"><UserPlus size={22} /></span>
        <h2 className="mt-4 font-tape-display text-[22px] font-medium leading-tight text-black">Waiting for your guests</h2>
        <p className="mt-1 text-[14px] text-[#4A4E55]">Send a link. No download, no account.</p>
        <div className="mt-5"><InviteLinks sessionId={sessionId} compact /></div>
      </div>
    </div>
  );
}
