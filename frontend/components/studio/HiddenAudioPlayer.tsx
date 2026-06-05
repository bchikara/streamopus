'use client';
import { useEffect, useRef } from 'react';

interface HiddenAudioPlayerProps {
  stream: MediaStream | null;
}

export function HiddenAudioPlayer({ stream }: HiddenAudioPlayerProps) {
  const audioRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !stream) return;

    audio.srcObject = stream;

    return () => {
      audio.srcObject = null;
    };
  }, [stream]);

  return (
    <video
      ref={audioRef}
      autoPlay
      playsInline
      muted={false}
      style={{ display: 'none' }}
    />
  );
}
