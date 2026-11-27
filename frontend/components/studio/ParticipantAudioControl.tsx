'use client';

import { logger } from '@/lib/logger';
import { useEffect, useRef } from 'react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { isPlayInterrupted } from '@/lib/media/isPlayInterrupted';

interface ParticipantAudioControlProps {
  sourceId: string;
  userId?: string;
  stream: MediaStream | null;
  isMicOn?: boolean;
}

/**
 * Autoplay unlock shared by every person's audio element: one document click
 * listener for the whole page (it used to be one per person), armed while any
 * element is mounted, and it starts every element still paused.
 */
const waiting = new Set<HTMLAudioElement>();
let unlockArmed = false;

function onFirstClick(): void {
  unlockArmed = false;
  waiting.forEach((el) => {
    if (!el.paused) return;
    el.play().catch((err) => {
      if (!isPlayInterrupted(err)) logger.error('[ParticipantAudioControl] Failed to play after click:', err);
    });
  });
}

function registerForUnlock(el: HTMLAudioElement): () => void {
  waiting.add(el);
  if (!unlockArmed) {
    unlockArmed = true;
    document.addEventListener('click', onFirstClick, { once: true });
  }
  return () => {
    waiting.delete(el);
    if (waiting.size === 0 && unlockArmed) {
      document.removeEventListener('click', onFirstClick);
      unlockArmed = false;
    }
  };
}

export default function ParticipantAudioControl({ sourceId, userId, stream, isMicOn = true }: ParticipantAudioControlProps) {
  const { globalAudioSettings } = useResilientStudio();
  const audioRef = useRef<HTMLAudioElement>(null);

  const identifier = sourceId || (userId ? `${userId}-camera` : '');
  const settings = globalAudioSettings.get(identifier) || { volume: 100, muted: false };

  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement || !stream) return;

    try {
      audioElement.srcObject = stream;
      audioElement.muted = false;

      const playPromise = audioElement.play();
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          if (!isPlayInterrupted(err)) logger.error(`[ParticipantAudioControl] Play failed for ${identifier}:`, err);
        });
      }
    } catch (error) {
      logger.error(`[ParticipantAudioControl] Error setting up audio for ${identifier}:`, error);
    }

    return () => {
      try {
        audioElement.pause();
        audioElement.srcObject = null;
      } catch (error) {
        logger.error(`[ParticipantAudioControl] Cleanup error for ${identifier}:`, error);
      }
    };
  }, [stream, identifier]);

  // Volume is applied when something it depends on changes, never on a timer: the settings, the
  // mic flag, and the track itself (mute/unmute, or a track added or removed on the stream).
  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement) return;

    const apply = () => {
      const audioTrack = stream?.getAudioTracks()[0];
      const trackDisabled = Boolean(audioTrack && !audioTrack.enabled);
      const shouldMute = settings.muted || trackDisabled || !isMicOn;
      const target = shouldMute ? 0 : settings.volume / 100;
      if (Math.abs(audioElement.volume - target) > 0.01) audioElement.volume = target;
    };
    apply();
    if (!stream) return;

    const tracks = stream.getAudioTracks();
    tracks.forEach((t) => { t.addEventListener('mute', apply); t.addEventListener('unmute', apply); });
    stream.addEventListener('addtrack', apply);
    stream.addEventListener('removetrack', apply);
    return () => {
      tracks.forEach((t) => { t.removeEventListener('mute', apply); t.removeEventListener('unmute', apply); });
      stream.removeEventListener('addtrack', apply);
      stream.removeEventListener('removetrack', apply);
    };
  }, [settings.volume, settings.muted, stream, isMicOn]);

  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement) return;
    return registerForUnlock(audioElement);
  }, []);

  return (
    <audio
      ref={audioRef}
      autoPlay
      playsInline
      muted={false}
      style={{ display: 'none' }}
    />
  );
}
