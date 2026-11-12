'use client';
import { X } from 'lucide-react';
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
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[28px] border-2 border-dashed border-black/30 bg-white p-6">
      <button type="button" onClick={onClose} aria-label="Hide" className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
        <X size={16} />
      </button>
      <div className="w-full max-w-md space-y-5">
        <div>
          <h2 className="font-tape-display text-[24px] font-medium leading-tight text-black">Waiting for your guests</h2>
          <p className="mt-1 text-[14px] text-[#4A4E55]">Send a link. They join from the browser, no download.</p>
        </div>
        <InviteLinks sessionId={sessionId} />
      </div>
    </div>
  );
}
