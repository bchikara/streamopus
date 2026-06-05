'use client';

import { logger } from '@/lib/logger';

import React, { useEffect, useRef, useState } from 'react';

interface AudioWaveformProps {
  audioUrl: string;
  height?: number;
  barWidth?: number;
  barGap?: number;
  barColor?: string;
  className?: string;
}

export default function AudioWaveform({
  audioUrl,
  height = 64,
  barWidth = 2,
  barGap = 1,
  barColor = 'rgba(168, 85, 247, 0.6)', // Purple color
  className = '',
}: AudioWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const generateWaveform = async () => {
      if (!canvasRef.current || !audioUrl) return;

      setIsLoading(true);
      setError(null);

      try {
        // Create audio context
        const audioContext = new (window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();

        // Fetch audio file with credentials for authenticated requests
        const response = await fetch(audioUrl, {
          credentials: 'include',
        });
        if (!response.ok) throw new Error('Failed to fetch audio');

        const arrayBuffer = await response.arrayBuffer();
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

        // Get audio data from first channel
        const rawData = audioBuffer.getChannelData(0);
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Set canvas size
        const width = canvas.offsetWidth;
        canvas.width = width;
        canvas.height = height;

        // Calculate how many bars we can fit
        const totalBarWidth = barWidth + barGap;
        const samples = Math.floor(width / totalBarWidth);

        // Normalize data
        const blockSize = Math.floor(rawData.length / samples);
        const filteredData = [];
        for (let i = 0; i < samples; i++) {
          const blockStart = blockSize * i;
          let sum = 0;
          for (let j = 0; j < blockSize; j++) {
            sum += Math.abs(rawData[blockStart + j]);
          }
          filteredData.push(sum / blockSize);
        }

        // Normalize to height
        const multiplier = Math.pow(Math.max(...filteredData), -1);
        const normalizedData = filteredData.map(n => n * multiplier);

        // Draw waveform
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = barColor;

        normalizedData.forEach((value, index) => {
          const barHeight = value * height * 0.9; // Use 90% of height
          const x = index * totalBarWidth;
          const y = (height - barHeight) / 2; // Center vertically

          // Draw bar
          ctx.fillRect(x, y, barWidth, barHeight);
        });

        setIsLoading(false);
        audioContext.close();
      } catch (err) {
        logger.error('Error generating waveform:', err);
        setError('Failed to generate waveform');
        setIsLoading(false);
      }
    };

    generateWaveform();
  }, [audioUrl, height, barWidth, barGap, barColor]);

  if (error) {
    return (
      <div className={`flex items-center justify-center ${className}`} style={{ height }}>
        <span className="text-xs text-red-400">Failed to load waveform</span>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className={`flex items-center justify-center ${className}`} style={{ height }}>
        <div className="flex gap-1">
          {[...Array(20)].map((_, i) => (
            <div
              key={i}
              className="w-0.5 bg-purple-500/30 animate-pulse rounded"
              style={{
                height: `${Math.random() * 100}%`,
                animationDelay: `${i * 0.05}s`,
              }}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      className={`w-full ${className}`}
      style={{ height }}
    />
  );
}
