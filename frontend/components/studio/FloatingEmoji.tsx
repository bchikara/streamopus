'use client';

import React, { useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export interface FloatingEmojiData {
  id: string;
  emoji: string;
  timestamp: number;
}

interface FloatingEmojiContainerProps {
  emojis: FloatingEmojiData[];
  onEmojiComplete: (id: string) => void;
}

export function FloatingEmojiContainer({ emojis, onEmojiComplete }: FloatingEmojiContainerProps) {
  // Debug: Log when emojis change
  React.useEffect(() => {
    console.log('🎨 [FloatingEmoji] Emoji count:', emojis.length, emojis.map(e => e.emoji));
  }, [emojis]);

  return (
    <AnimatePresence mode="popLayout">
      {emojis.map((emoji, index) => {
        // Generate random trajectory for each emoji - Much slower upward motion
        const randomStartX = (Math.random() - 0.5) * 60; // Wider random horizontal start
        const randomEndX = randomStartX + (Math.random() - 0.5) * 100; // More horizontal spread
        const randomDuration = 12 + Math.random() * 4; // 12-16 seconds - very slow, graceful

        return (
          <motion.div
            key={emoji.id}
            initial={{
              x: randomStartX,
              y: 0,
              scale: 0,
              opacity: 0,
            }}
            animate={{
              x: randomEndX,
              y: -350, // Float up 350px - reduced distance for slower feel
              scale: [0, 1.3, 1.1], // Pop in, maintain size
              opacity: [0, 1, 1, 0.8, 0], // Fade in, stay visible longer, then fade out
            }}
            exit={{
              opacity: 0,
              scale: 0.5,
            }}
            transition={{
              duration: randomDuration,
              ease: [0.25, 0.1, 0.25, 1], // Custom ease for smooth motion
              opacity: {
                times: [0, 0.1, 0.5, 0.85, 1], // Quick fade in, stay, then fade out
                ease: "easeInOut",
              },
              scale: {
                times: [0, 0.15, 1], // Pop in quickly, maintain
                ease: "easeOut",
              },
              y: {
                ease: [0.33, 0.0, 0.2, 1], // Smooth upward motion
              },
              x: {
                ease: "easeOut", // Smooth horizontal drift
              },
            }}
            onAnimationComplete={() => {
              onEmojiComplete(emoji.id);
            }}
            style={{
              position: 'absolute',
              bottom: '15px',
              left: '50%', // Start from center bottom
              marginLeft: '-28px', // Center the emoji (half of fontSize)
              fontSize: '56px',
              pointerEvents: 'none',
              zIndex: 9999 + index, // Very high z-index to stay above everything
              willChange: 'transform, opacity',
              filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))', // Subtle shadow for depth
            }}
          >
            {emoji.emoji}
          </motion.div>
        );
      })}
    </AnimatePresence>
  );
}
