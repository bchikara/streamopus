'use client';

import React, { useRef, useMemo } from 'react';
import { downsampleWaveform } from '@/lib/recording/WaveformGenerator';

interface StaticWaveformProps {
  waveformData: number[];
  currentTime?: number;
  duration?: number;
  height?: number;
  barColor?: string;
  progressColor?: string;
  className?: string;
  onSeek?: (time: number) => void;
  maxBars?: number; // Maximum number of bars to display (default: 500)
}

export default function StaticWaveform({
  waveformData,
  currentTime = 0,
  duration = 0,
  height = 48,
  barColor = 'rgba(168, 85, 247, 0.3)',
  progressColor = 'rgba(168, 85, 247, 0.8)',
  className = '',
  onSeek,
  maxBars = 500,
}: StaticWaveformProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  // Downsample if needed and normalize the data to 0-1 range
  const normalizedData = useMemo(() => {
    if (!waveformData || waveformData.length === 0) {
      return [];
    }

    // Downsample to maxBars if we have more samples than needed
    const sampledData = waveformData.length > maxBars
      ? downsampleWaveform(waveformData, maxBars)
      : waveformData;

    // Normalize to 0-1 range
    const max = Math.max(...sampledData);
    return max > 0 ? sampledData.map(value => value / max) : sampledData;
  }, [waveformData, maxBars]);

  if (!waveformData || waveformData.length === 0) {
    return null;
  }

  // Calculate progress percentage
  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;

  // Handle click to seek
  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onSeek || !containerRef.current || duration === 0) return;

    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const percent = x / rect.width;
    const seekTime = percent * duration;
    onSeek(seekTime);
  };

  return (
    <div
      ref={containerRef}
      className={'flex items-center cursor-pointer relative w-full overflow-hidden ' + className}
      style={{ height: height + 'px' }}
      onClick={handleClick}
    >
      {normalizedData.map((value, index) => {
        const barPercent = (index / normalizedData.length) * 100;
        const isPlayed = barPercent < progressPercent;

        return (
          <div
            key={index}
            className="transition-all"
            style={{
              flex: '1 1 0%',
              minWidth: 0,
              height: Math.max(value * 100, 5) + '%',
              backgroundColor: isPlayed ? progressColor : barColor,
              borderRadius: '1px',
            }}
          />
        );
      })}
    </div>
  );
}
