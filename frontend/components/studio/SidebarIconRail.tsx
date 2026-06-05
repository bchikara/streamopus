'use client';

import { Users, MessageCircle, Package, Type, Music } from 'lucide-react';

interface SidebarIconRailProps {
  isHost: boolean;
  showPeople: boolean;
  showChat: boolean;
  showBrand: boolean;
  showText: boolean;
  showMedia: boolean;
  joinRequestCount: number;
  onTogglePeople: () => void;
  onToggleChat: () => void;
  onToggleBrand: () => void;
  onToggleText: () => void;
  onToggleMedia: () => void;
}

export function SidebarIconRail({
  isHost, showPeople, showChat, showBrand, showText, showMedia,
  joinRequestCount,
  onTogglePeople, onToggleChat, onToggleBrand, onToggleText, onToggleMedia,
}: SidebarIconRailProps) {
  return (
    <div className="fixed right-0 top-1/2 -translate-y-1/2 w-14 bg-opus-dark-900/80 backdrop-blur-xl border-l border-white/10 flex flex-col items-center py-5 gap-5 z-50 rounded-l-2xl shadow-2xl">
      <button
        onClick={onTogglePeople}
        className={`flex flex-col items-center gap-0.5 transition-colors relative ${showPeople ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'}`}
      >
        <Users className="w-4 h-4" />
        <span className="text-[9px]">People</span>
        {isHost && joinRequestCount > 0 && (
          <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-600 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
            {joinRequestCount}
          </span>
        )}
      </button>

      <button
        onClick={onToggleChat}
        className={`flex flex-col items-center gap-0.5 transition-colors ${showChat ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'}`}
      >
        <MessageCircle className="w-4 h-4" />
        <span className="text-[9px]">Chat</span>
      </button>

      {isHost && (
        <>
          <button
            onClick={onToggleBrand}
            className={`flex flex-col items-center gap-0.5 transition-colors ${showBrand ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'}`}
          >
            <Package className="w-4 h-4" />
            <span className="text-[9px]">Brand</span>
          </button>
          <button
            onClick={onToggleText}
            className={`flex flex-col items-center gap-0.5 transition-colors ${showText ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'}`}
          >
            <Type className="w-4 h-4" />
            <span className="text-[9px]">Text</span>
          </button>
          <button
            onClick={onToggleMedia}
            className={`flex flex-col items-center gap-0.5 transition-colors ${showMedia ? 'text-opus-purple-400' : 'text-gray-500 hover:text-white'}`}
          >
            <Music className="w-4 h-4" />
            <span className="text-[9px]">Media</span>
          </button>
        </>
      )}
    </div>
  );
}
