'use client';

import { logger } from '@/lib/logger';

import React, { useEffect, useRef } from 'react';

interface SimpleAudioWaveformProps {
  audioElement: HTMLAudioElement | null;
  height?: number;
  barColor?: string;
  className?: string;
}

export default function SimpleAudioWaveform({
  audioElement,
  height = 64,
  barColor = 'rgba(168, 85, 247, 0.6)',
  className = '',
}: SimpleAudioWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const dataArrayRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const animationRef = useRef<number | null>(null);
  const isConnectedRef = useRef(false);

  useEffect(() => {
    if (!audioElement || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Set canvas size
    const width = canvas.offsetWidth;
    canvas.width = width;
    canvas.height = height;

    try {
      // Create audio context and analyser ONLY ONCE
      if (!isConnectedRef.current) {
        const AudioContextCtor =
          window.AudioContext ||
          (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        const audioContext = new AudioContextCtor();
        audioContextRef.current = audioContext;

        // Create source and analyser
        const source = audioContext.createMediaElementSource(audioElement);
        const analyser = audioContext.createAnalyser();

        analyser.fftSize = 256;

        // Connect: source -> analyser -> destination (speakers)
        source.connect(analyser);
        analyser.connect(audioContext.destination);

        sourceRef.current = source;
        analyserRef.current = analyser;
        dataArrayRef.current = new Uint8Array(analyser.frequencyBinCount);
        isConnectedRef.current = true;

        // Resume audio context on first user interaction
        const resumeContext = () => {
          if (audioContext.state === 'suspended') {
            audioContext.resume();
          }
        };
        audioElement.addEventListener('play', resumeContext);
      }

      const analyser = analyserRef.current;
      const dataArray = dataArrayRef.current;

      if (!analyser || !dataArray) {
        throw new Error('Analyser not initialized');
      }

      // Animation loop to draw waveform
      const draw = () => {
        if (!ctx || !analyser || !dataArray) return;

        analyser.getByteFrequencyData(dataArray);

        // Clear canvas
        ctx.fillStyle = 'transparent';
        ctx.fillRect(0, 0, width, height);

        // Draw bars
        const barWidth = (width / dataArray.length) * 2.5;
        let x = 0;

        for (let i = 0; i < dataArray.length; i++) {
          const barHeight = (dataArray[i] / 255) * height * 0.8;
          const y = (height - barHeight) / 2;

          ctx.fillStyle = barColor;
          ctx.fillRect(x, y, barWidth - 1, barHeight);

          x += barWidth;
        }

        animationRef.current = requestAnimationFrame(draw);
      };

      draw();

      return () => {
        if (animationRef.current) {
          cancelAnimationFrame(animationRef.current);
        }
      };
    } catch (error) {
      logger.error('Error setting up audio visualization:', error);

      // Draw static placeholder waveform
      ctx.fillStyle = barColor;
      const numBars = 50;
      const barWidth = width / numBars;

      for (let i = 0; i < numBars; i++) {
        const barHeight = Math.random() * height * 0.6 + height * 0.2;
        const y = (height - barHeight) / 2;
        ctx.fillRect(i * barWidth, y, barWidth - 2, barHeight);
      }
    }
  }, [audioElement, height, barColor]);

  return (
    <canvas
      ref={canvasRef}
      className={`w-full ${className}`}
      style={{ height }}
    />
  );
}
