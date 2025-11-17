'use client';

import { useEffect, useRef } from 'react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';

interface ParticipantAudioControlProps {
  sourceId: string; // Format: 'userId-sourceType' or 'userId-sourceType-index'
  userId?: string; // Legacy support - will be deprecated
  stream: MediaStream | null;
}

/**
 * Component that applies broadcast audio control to participant audio sources
 * This ensures all participants hear the same audio mix as set by the host
 *
 * Now supports multiple audio sources per participant:
 * - Camera/Mic audio (userId-camera)
 * - Screen share audio (userId-screen)
 * - HDMI capture audio (userId-hdmi-1, userId-hdmi-2, etc.)
 * - Media playback audio (userId-media)
 */
export default function ParticipantAudioControl({ sourceId, userId, stream }: ParticipantAudioControlProps) {
  const { globalAudioSettings } = useResilientStudio();
  const audioRef = useRef<HTMLAudioElement>(null);

  // Determine identifier (support both new sourceId and legacy userId)
  const identifier = sourceId || (userId ? `${userId}-camera` : '');

  // ✅ FIX: Get settings inside render to ensure reactive updates
  // This MUST recompute when globalAudioSettings changes
  const settings = globalAudioSettings.get(identifier) || { volume: 100, muted: false };

  // Set up stream (only when stream changes)
  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement || !stream) return;

    console.log(`🎚️ [ParticipantAudioControl] Setting up stream for source ${identifier}`);

    try {
      // Set the stream
      audioElement.srcObject = stream;

      // Explicitly unmute the element
      audioElement.muted = false;

      console.log(`🎚️ [ParticipantAudioControl] Stream configured:`, {
        sourceId: identifier,
        streamId: stream.id,
        audioTracks: stream.getAudioTracks().length,
        srcObject: !!audioElement.srcObject,
      });

      // Try to play
      const playPromise = audioElement.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            console.log(`✅ [ParticipantAudioControl] Audio playing for ${identifier}`);
          })
          .catch((err) => {
            console.error(`❌ [ParticipantAudioControl] Play failed for ${identifier}:`, err);
            console.log('💡 Try clicking anywhere on the page to enable audio');
          });
      }
    } catch (error) {
      console.error(`❌ [ParticipantAudioControl] Error setting up audio for ${identifier}:`, error);
    }

    return () => {
      try {
        if (audioElement) {
          audioElement.pause();
          audioElement.srcObject = null;
        }
      } catch (error) {
        console.error(`❌ [ParticipantAudioControl] Cleanup error for ${identifier}:`, error);
      }
    };
  }, [stream, identifier]);

  // Update volume/mute settings (whenever settings change)
  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement) {
      console.error(`❌ [ParticipantAudioControl] Audio element not found for ${identifier}`);
      return;
    }

    // Get fresh settings from globalAudioSettings (in case of stale closure)
    const freshSettings = globalAudioSettings.get(identifier) || { volume: 100, muted: false };

    // Apply volume (0-100 to 0-1)
    const newVolume = freshSettings.muted ? 0 : freshSettings.volume / 100;

    console.log(`🔊 [ParticipantAudioControl] APPLYING VOLUME for ${identifier}:`, {
      oldVolume: audioElement.volume,
      newVolume: newVolume,
      settingsVolume: freshSettings.volume,
      settingsMuted: freshSettings.muted,
      audioElementBefore: audioElement.volume,
    });

    audioElement.volume = newVolume;

    console.log(`✅ [ParticipantAudioControl] Volume APPLIED for ${identifier}:`, {
      volume: freshSettings.volume,
      muted: freshSettings.muted,
      audioElementVolumeAfter: audioElement.volume,
      actualAudioVolume: audioElement.volume,
    });
  }, [settings.volume, settings.muted, identifier, globalAudioSettings]);

  // Add click handler to resume audio if blocked
  useEffect(() => {
    const handleClick = () => {
      const audioElement = audioRef.current;
      if (audioElement && audioElement.paused) {
        console.log('🔊 [ParticipantAudioControl] User clicked - attempting to play audio');
        audioElement.play().catch(err => {
          console.error('Failed to play after click:', err);
        });
      }
    };

    document.addEventListener('click', handleClick, { once: true });
    return () => {
      document.removeEventListener('click', handleClick);
    };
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
