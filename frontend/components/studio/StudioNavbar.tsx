'use client';

import { ArrowLeft, Plus, HelpCircle, Settings, Facebook } from 'lucide-react';

interface StudioNavbarProps {
  userName: string;
  isHost: boolean;
  onBack: () => void;
  onSettings: () => void;
  onInvite: () => void;
  onLiveStream: () => void;
}

export function StudioNavbar({ userName, isHost, onBack, onSettings, onInvite, onLiveStream }: StudioNavbarProps) {
  return (
    <div className="h-20 bg-opus-dark-900/50 backdrop-blur-xl border-b border-white/5 relative z-10">
      <div className="h-full px-8 py-4 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button onClick={onBack} className="text-gray-400 hover:text-white transition-colors">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center shadow-lg relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-white/20 to-transparent" />
              <svg className="w-5 h-5 text-white relative z-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
              </svg>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-bold gradient-text">Opus</span>
              <span className="text-gray-400">|</span>
              <span className="text-gray-300">{userName}'s studio</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {isHost && (
            <>
              <button className="w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-700 flex items-center justify-center text-white transition-colors" title="Facebook">
                <Facebook className="w-4 h-4" />
              </button>
              <button className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors" title="Custom Platform">
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2L2 7v10c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-10-5z"/>
                </svg>
              </button>
              <button
                onClick={onLiveStream}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
                title="Add streaming destination"
              >
                <Plus className="w-4 h-4" />
              </button>
            </>
          )}
          <button className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors" title="Help">
            <HelpCircle className="w-4 h-4" />
          </button>
          <button
            onClick={onSettings}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
            title="Settings"
          >
            <Settings className="w-4 h-4" />
          </button>
          {isHost && (
            <button
              onClick={onInvite}
              className="px-4 py-2 bg-[#7c3aed] hover:bg-[#6d28d9] text-white text-sm font-medium rounded-lg transition-colors"
            >
              Invite
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
