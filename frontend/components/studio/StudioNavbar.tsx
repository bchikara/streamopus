'use client';

import { ArrowLeft, Radio, HelpCircle, Settings } from 'lucide-react';

interface StudioNavbarProps {
  /** The session's name; the same for everyone in the room. */
  title: string;
  isHost: boolean;
  canInvite: boolean;
  onBack: () => void;
  onSettings: () => void;
  onInvite: () => void;
  onLiveStream: () => void;
}

export function StudioNavbar({ title, isHost, canInvite, onBack, onSettings, onInvite, onLiveStream }: StudioNavbarProps) {
  return (
    <div className="h-14 bg-cue-bg/70 backdrop-blur-xl border-b border-white/[0.06] relative z-10">
      <div className="h-full px-6 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button
            onClick={onBack}
            className="w-9 h-9 -ml-1.5 rounded-full flex items-center justify-center text-cue-muted hover:text-cue-text hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 transition-colors"
            title="Back to dashboard"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-cue-lg bg-cue-lime flex items-center justify-center">
              <svg className="w-4 h-4 text-cue-bg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
              </svg>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="font-display font-semibold text-cue-text">Cue</span>
              <span className="text-cue-faint">/</span>
              <span className="text-cue-muted truncate max-w-[200px]">{title}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isHost && (
            <button
              onClick={onLiveStream}
              className="h-9 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center gap-2 text-cue-text text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 transition-colors"
              title="Go live / add streaming destination"
            >
              <Radio className="w-4 h-4" />
              Go live
            </button>
          )}
          <button
            className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-cue-muted hover:text-cue-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 transition-colors"
            title="Help"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
          <button
            onClick={onSettings}
            className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-cue-muted hover:text-cue-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 transition-colors"
            title="Settings"
          >
            <Settings className="w-4 h-4" />
          </button>
          {canInvite && (
            <button
              onClick={onInvite}
              className="px-4 h-9 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg text-sm font-semibold rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50 transition-colors"
            >
              Invite
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
