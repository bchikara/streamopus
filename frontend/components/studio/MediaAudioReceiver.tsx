'use client';

import { useEffect, useRef } from 'react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';

/**
 * MediaAudioReceiver - Plays media audio streams from WebRTC
 *
 * IMPORTANT: Plays media audio separately from camera/mic video
 * This prevents video freeze and pixelation issues when media goes live
 *
 * How it works:
 * - Monitors all participants for mediaStream
 * - Creates hidden audio elements for each media stream
 * - Automatically plays/stops as streams are added/removed
 */
export default function MediaAudioReceiver() {
  const { participants } = useResilientStudio();
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  useEffect(() => {
    const currentElements = audioElementsRef.current;

    // Cleanup function to remove all audio elements
    return () => {
      currentElements.forEach((audio, socketId) => {
        console.log('🧹 [MediaAudioReceiver] Cleaning up audio element for:', socketId);
        audio.pause();
        audio.srcObject = null;
        audio.remove();
      });
      currentElements.clear();
    };
  }, []);

  useEffect(() => {
    // Get all participants with media streams
    const participantsWithMedia = Array.from(participants.values()).filter(
      (p) => p.mediaStream != null
    );

    console.log('🎵 [MediaAudioReceiver] Participants with media:', {
      total: participants.size,
      withMedia: participantsWithMedia.length,
      details: participantsWithMedia.map(p => ({
        socketId: p.socketId,
        name: p.userName,
        streamId: p.mediaStream?.id,
        tracks: p.mediaStream?.getTracks().length,
      })),
    });

    // Create/update audio elements for participants with media
    participantsWithMedia.forEach((participant) => {
      const { socketId, mediaStream, userName } = participant;

      if (!mediaStream) return;

      // Check if we already have an audio element for this participant
      let audioElement = audioElementsRef.current.get(socketId);

      if (!audioElement) {
        // Create new audio element
        console.log('🎵 [MediaAudioReceiver] Creating audio element for:', userName);
        audioElement = document.createElement('audio');
        audioElement.autoplay = true;
        audioElement.muted = false;
        audioElement.controls = false; // Hidden
        audioElement.style.display = 'none';
        document.body.appendChild(audioElement);
        audioElementsRef.current.set(socketId, audioElement);
      }

      // Set/update stream
      if (audioElement.srcObject !== mediaStream) {
        console.log('🎵 [MediaAudioReceiver] Setting media stream for:', userName, {
          streamId: mediaStream.id,
          tracks: mediaStream.getTracks().length,
          trackDetails: mediaStream.getTracks().map(t => ({
            id: t.id,
            kind: t.kind,
            enabled: t.enabled,
            readyState: t.readyState,
          })),
        });
        audioElement.srcObject = mediaStream;

        // Auto-play (should work since it's triggered by user action)
        audioElement.play().catch((err) => {
          console.error('❌ [MediaAudioReceiver] Failed to play media audio:', err);
        });
      }
    });

    // Remove audio elements for participants without media
    const participantSocketIds = new Set(participantsWithMedia.map((p) => p.socketId));
    audioElementsRef.current.forEach((audioElement, socketId) => {
      if (!participantSocketIds.has(socketId)) {
        console.log('🛑 [MediaAudioReceiver] Removing audio element for:', socketId);
        audioElement.pause();
        audioElement.srcObject = null;
        audioElement.remove();
        audioElementsRef.current.delete(socketId);
      }
    });
  }, [participants]);

  // This component doesn't render anything visible
  return null;
}
