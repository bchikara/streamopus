'use client';

import React, { useEffect, useRef } from 'react';

interface StaticWaveformProps {
  waveformData: number[]; // Array of amplitude values (0-1)
  currentTime?: number; // Current playback time in seconds
  duration?: number; // Total duration in seconds
  height?: number;
  barColor?: string;
  progressColor?: string;
  backgroundColor?: string;
  className?: string;
  onSeek?: (time: number) => void; // Callback when user clicks to seek
}

export default function StaticWaveform({
  waveformData,
  currentTime = 0,
  duration = 0,
  height = 64,
  barColor = 'rgba(168, 85, 247, 0.3)',
  progressColor = 'rgba(168, 85, 247, 0.8)',
  backgroundColor = 'transparent',
  className = '',
  onSeek,
}: StaticWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Draw the waveform
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || !waveformData || waveformData.length === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Set canvas size to match container (use device pixel ratio for sharp rendering)
    const dpr = window.devicePixelRatio || 1;
    const width = container.offsetWidth;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.scale(dpr, dpr);

    // Clear canvas
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, width, height);

    // Calculate bar width (no gaps for smooth appearance)
    const barCount = waveformData.length;
    const barWidth = width / barCount;

    // Calculate progress position
    const progressRatio = duration > 0 ? currentTime / duration : 0;
    const progressX = width * progressRatio;

    // Draw symmetric waveform bars (mirrored top and bottom)
    const centerY = height / 2;

    for (let i = 0; i < barCount; i++) {
      const amplitude = waveformData[i];

      // Minimum height for visibility, scale each half to 45% of canvas height
      const minBarHeight = 1;
      const halfBarHeight = Math.max(minBarHeight, amplitude * (height / 2) * 0.9);

      const x = i * barWidth;

      // Use progress color for bars before current time, regular color after
      ctx.fillStyle = x <= progressX ? progressColor : barColor;

      // Draw top half (above center)
      ctx.fillRect(x, centerY - halfBarHeight, Math.ceil(barWidth), halfBarHeight);

      // Draw bottom half (below center, mirrored)
      ctx.fillRect(x, centerY, Math.ceil(barWidth), halfBarHeight);
    }
  }, [waveformData, currentTime, duration, height, barColor, progressColor, backgroundColor]);

  // Handle click to seek
  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onSeek || !containerRef.current || !duration) return;

    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const clickRatio = x / rect.width;
    const seekTime = clickRatio * duration;

    onSeek(seekTime);
  };

  return (
    <div
      ref={containerRef}
      className={`w-full relative ${onSeek ? 'cursor-pointer' : ''} ${className}`}
      style={{ height }}
      onClick={handleClick}
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full"
        style={{ height }}
      />
    </div>
  );
}
