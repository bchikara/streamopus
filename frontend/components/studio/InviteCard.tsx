'use client';
import { Users } from 'lucide-react';
import { InviteLinks } from '@/components/studio/InviteLinks';

interface InviteCardProps {
  sessionId: string;
  onClose: () => void;
}

/** The empty-room tile: who to bring in, with the same two links as the invite modal. */
export function InviteCard({ sessionId, onClose }: InviteCardProps) {
  return (
    <div className="w-full h-full bg-white/5 backdrop-blur-xl rounded-cue-xl shadow-cue-panel flex flex-col border border-white/[0.08] overflow-hidden relative">
      {/* Close button */}
      <button
        onClick={onClose}
        className="absolute top-3 right-3 w-8 h-8 flex items-center justify-center text-cue-faint hover:text-cue-text transition-colors rounded-full hover:bg-white/5 z-10"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>

      <div className="p-4 md:p-6 overflow-y-auto h-full flex items-center justify-center">
        <div className="space-y-4 md:space-y-6 text-center max-w-lg w-full">
          {/* Heading */}
          <div>
            <h2 className="text-cue-text text-2xl font-bold mb-2">Invite people</h2>
            <p className="text-cue-muted text-sm">
              Invite people to join you for a recording session.
            </p>
          </div>

          {/* Icon placeholder */}
          <div className="w-32 h-32 md:w-48 md:h-48 mx-auto bg-cue-lime/15 rounded-full flex items-center justify-center">
            <Users className="w-16 h-16 md:w-24 md:h-24 text-cue-lime" strokeWidth={1.5} />
          </div>

          <InviteLinks sessionId={sessionId} />
        </div>
      </div>
    </div>
  );
}
