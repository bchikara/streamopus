'use client';

import { useEffect, useRef } from 'react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';

interface ParticipantAudioControlProps {
  sourceId: string; // Format: 'userId-sourceType' or 'userId-sourceType-index'
  userId?: string; // Legacy support - will be deprecated
  stream: MediaStream | null;
  isMicOn?: boolean; // Participant's mic state - used for mute-by-default behavior (like Zoom/Discord)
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
export default function ParticipantAudioControl({ sourceId, userId, stream, isMicOn = true }: ParticipantAudioControlProps) {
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

  // Update volume/mute settings (whenever settings change OR stream changes)
  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement) {
      console.error(`❌ [ParticipantAudioControl] Audio element not found for ${identifier}`);
      return;
    }

    // ✅ FIX: Check if audio track is disabled by sender (they muted themselves)
    const audioTracks = stream?.getAudioTracks() || [];
    const audioTrack = audioTracks[0];
    const trackDisabled = audioTrack && !audioTrack.enabled;

    // Get fresh settings from globalAudioSettings (in case of stale closure)
    const freshSettings = globalAudioSettings.get(identifier) || { volume: 100, muted: false };

    // ✅ ZOOM/DISCORD BEHAVIOR: Mute if ANY of these conditions are true:
    // 1. Host muted them (freshSettings.muted)
    // 2. Participant disabled their track (trackDisabled)
    // 3. Participant's mic is OFF (isMicOn === false) - prevents hearing voice before WebRTC established
    const shouldMute = freshSettings.muted || trackDisabled || !isMicOn;

    // Apply volume (0-100 to 0-1)
    const newVolume = shouldMute ? 0 : freshSettings.volume / 100;

    console.log(`🔊 [ParticipantAudioControl] APPLYING VOLUME for ${identifier}:`, {
      oldVolume: audioElement.volume,
      newVolume: newVolume,
      settingsVolume: freshSettings.volume,
      settingsMuted: freshSettings.muted,
      trackDisabled: trackDisabled,
      participantMicOn: isMicOn, // ✅ Log participant's mic state
      shouldMute: shouldMute,
      audioElementBefore: audioElement.volume,
    });

    audioElement.volume = newVolume;

    console.log(`✅ [ParticipantAudioControl] Volume APPLIED for ${identifier}:`, {
      volume: freshSettings.volume,
      muted: freshSettings.muted,
      trackDisabled: trackDisabled,
      participantMicOn: isMicOn,
      finalVolume: audioElement.volume,
    });
  }, [settings.volume, settings.muted, identifier, globalAudioSettings, stream, isMicOn]); // ✅ Add isMicOn dependency

  // ✅ FIX: Monitor track enabled state changes (for when sender toggles mic)
  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement || !stream) return;

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return;

    const audioTrack = audioTracks[0];

    // Check track state periodically (since track.enabled changes don't fire events)
    const checkInterval = setInterval(() => {
      const freshSettings = globalAudioSettings.get(identifier) || { volume: 100, muted: false };
      const trackDisabled = !audioTrack.enabled;
      // ✅ ZOOM/DISCORD BEHAVIOR: Include isMicOn in mute check
      const shouldMute = freshSettings.muted || trackDisabled || !isMicOn;
      const targetVolume = shouldMute ? 0 : freshSettings.volume / 100;

      // Only update if volume needs to change
      if (Math.abs(audioElement.volume - targetVolume) > 0.01) {
        console.log(`🔄 [ParticipantAudioControl] Track state changed for ${identifier}:`, {
          trackEnabled: audioTrack.enabled,
          participantMicOn: isMicOn,
          currentVolume: audioElement.volume,
          targetVolume: targetVolume
        });
        audioElement.volume = targetVolume;
      }
    }, 500); // Check every 500ms

    return () => {
      clearInterval(checkInterval);
    };
  }, [stream, identifier, globalAudioSettings, isMicOn]); // ✅ Add isMicOn dependency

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
