'use client';

import { logger } from '@/lib/logger';
import React, { useEffect, useRef } from 'react';

interface VideoPlayerProps {
  stream: MediaStream | null;
  mirrored?: boolean;
  className?: string;
  muted?: boolean;
  volume?: number;
  volumeMuted?: boolean;
}

export default function VideoPlayer({
  stream,
  mirrored = false,
  className = '',
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!stream) {
      if (video.srcObject) video.srcObject = null;
      return;
    }

    if (video.srcObject === stream) return;

    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack || videoTrack.readyState === 'ended') return;

    video.srcObject = stream;
    video.muted = true; // audio handled by ParticipantAudioControl
    video.play().catch((err) => logger.debug('[VideoPlayer] play failed', { err: String(err) }));
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      className={className}
      style={{
        transform: mirrored ? 'scaleX(-1)' : 'none',
        pointerEvents: 'none',
        objectFit: 'cover',
      }}
    />
  );
}
