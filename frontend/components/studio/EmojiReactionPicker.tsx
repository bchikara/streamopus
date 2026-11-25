'use client';

import React, { useEffect, useRef } from 'react';

export const REACTION_EMOJIS = [
  { emoji: '👍', name: 'thumbs up' },
  { emoji: '❤️', name: 'heart' },
  { emoji: '😂', name: 'laughing' },
  { emoji: '😍', name: 'heart eyes' },
  { emoji: '👏', name: 'clap' },
  { emoji: '🔥', name: 'fire' },
];

interface EmojiReactionPickerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectEmoji: (emoji: string) => void;
  anchorElement?: HTMLElement | null;
}

export default function EmojiReactionPicker({
  isOpen,
  onClose,
  onSelectEmoji,
}: EmojiReactionPickerProps) {
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    // Above its button on wide screens; on phones a full-width row above the dock, so it never runs off the edge.
    <div
      ref={pickerRef}
      className="absolute bottom-full left-1/2 z-[100] mb-3 -translate-x-1/2 max-sm:fixed max-sm:inset-x-3 max-sm:bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] max-sm:translate-x-0"
    >
      <style jsx>{`
        @keyframes scaleIn {
          0% {
            transform: translateY(10px) scale(0.8);
            opacity: 0;
          }
          100% {
            transform: translateY(0) scale(1);
            opacity: 1;
          }
        }
      `}</style>

      <div className="flex items-center gap-1 rounded-[18px] border-2 border-black bg-white p-2 shadow-[0_4px_0_0_#000] max-sm:flex-wrap max-sm:justify-center" style={{ animation: 'scaleIn 0.2s ease-out' }}>
        {REACTION_EMOJIS.map((reaction) => (
          <button
            key={reaction.emoji}
            onClick={() => {
              onSelectEmoji(reaction.emoji);
            }}
            className="grid h-11 w-11 place-items-center rounded-full text-[24px] transition-transform duration-150 hover:scale-110 hover:bg-[#F6F7F8] active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
            title={reaction.name}
          >
            {reaction.emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
