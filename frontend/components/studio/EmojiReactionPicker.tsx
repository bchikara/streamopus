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
  anchorElement,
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
    <div
      ref={pickerRef}
      className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-[#2a2d45]/95 backdrop-blur-xl border border-white/20 rounded-2xl shadow-2xl p-3 z-[100] animate-scale-in"
      style={{
        animation: 'scaleIn 0.2s ease-out',
      }}
    >
      <style jsx>{`
        @keyframes scaleIn {
          0% {
            transform: translate(-50%, 10px) scale(0.8);
            opacity: 0;
          }
          100% {
            transform: translate(-50%, 0) scale(1);
            opacity: 1;
          }
        }
      `}</style>

      <div className="flex items-center gap-2">
        {REACTION_EMOJIS.map((reaction) => (
          <button
            key={reaction.emoji}
            onClick={() => {
              onSelectEmoji(reaction.emoji);
            }}
            className="w-12 h-12 rounded-xl bg-white/10 hover:bg-white/20 hover:scale-110 flex items-center justify-center text-2xl transition-all duration-200 active:scale-95"
            title={reaction.name}
          >
            {reaction.emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
