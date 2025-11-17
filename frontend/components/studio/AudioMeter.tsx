'use client';

import React from 'react';
import { motion } from 'framer-motion';

interface AudioMeterProps {
  level: number; // 0-100
  className?: string;
}

export default function AudioMeter({ level, className = '' }: AudioMeterProps) {
  // Calculate segments (like a bar graph)
  const segments = 20;
  const activeSegments = Math.ceil((level / 100) * segments);

  const getSegmentColor = (index: number) => {
    const percentage = (index / segments) * 100;
    if (percentage > 85) return 'bg-red-500';
    if (percentage > 65) return 'bg-yellow-500';
    return 'bg-green-500';
  };

  return (
    <div className={`flex items-center gap-0.5 h-4 ${className}`}>
      {Array.from({ length: segments }).map((_, index) => (
        <div
          key={index}
          className={`flex-1 h-full rounded-sm transition-all duration-75 ${
            index < activeSegments
              ? getSegmentColor(index)
              : 'bg-white/10'
          }`}
          style={{
            opacity: index < activeSegments ? 0.8 + (index / segments) * 0.2 : 0.3,
          }}
        />
      ))}
    </div>
  );
}
