'use client';

import React from 'react';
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
  }, [emojis]);

  return (
    <AnimatePresence mode="popLayout">
      {emojis.map((emoji, index) => {
        // Generate random trajectory for each emoji - Very slow, gentle upward motion
        const randomStartX = (Math.random() - 0.5) * 60; // Wider random horizontal start
        const randomEndX = randomStartX + (Math.random() - 0.5) * 80; // Gentle horizontal spread
        const randomDuration = 10 + Math.random() * 3; // 10-13 seconds - very slow, gentle speed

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
              y: -180, // Float up only 180px - slower feel with less distance
              scale: [0, 1.3, 1.1], // Pop in, maintain size
              opacity: [0, 1, 1, 1, 1, 0.8, 0], // Fade in quickly, stay fully visible even longer, then fade out
            }}
            exit={{
              opacity: 0,
              scale: 0.5,
            }}
            transition={{
              duration: randomDuration,
              ease: "linear", // Linear for constant, predictable speed
              opacity: {
                times: [0, 0.05, 0.2, 0.5, 0.75, 0.92, 1], // Quick fade in, stay fully visible for most of animation, gradual fade out
                ease: "easeInOut",
              },
              scale: {
                times: [0, 0.1, 1], // Pop in quickly, maintain
                ease: "easeOut",
              },
              y: {
                ease: "linear", // Constant, very slow upward speed
              },
              x: {
                ease: "linear", // Constant horizontal drift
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
              // Absolute inside the tile, so this only orders emoji against each
              // other and the tile's own chrome — not against app-level layers.
              zIndex: 10 + index,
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
