'use client';

import { logger } from '@/lib/logger';

import { useEffect, useRef } from 'react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { isPlayInterrupted } from '@/lib/media/isPlayInterrupted';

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
      currentElements.forEach((audio) => {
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


    // Create/update audio elements for participants with media
    participantsWithMedia.forEach((participant) => {
      // Keyed by user id: participants from LiveKit have no socket id, so keying
      // by socketId put everyone on one element and only one person was heard.
      const { userId: socketId, mediaStream } = participant;

      if (!mediaStream) return;

      // Check if we already have an audio element for this participant
      let audioElement = audioElementsRef.current.get(socketId);

      if (!audioElement) {
        // Create new audio element
        audioElement = document.createElement('audio');
        audioElement.autoplay = true;
        audioElement.muted = false;
        audioElement.controls = false; // Hidden
        audioElement.style.display = 'none';
        // Whose voice this is: lets tests check who hears whom (producer push-to-talk, backstage).
        audioElement.dataset.audioFrom = socketId;
        document.body.appendChild(audioElement);
        audioElementsRef.current.set(socketId, audioElement);
      }

      // Set/update stream
      if (audioElement.srcObject !== mediaStream) {
        audioElement.srcObject = mediaStream;

        // Auto-play (should work since it's triggered by user action)
        audioElement.play().catch((err) => {
          if (!isPlayInterrupted(err)) logger.error('[MediaAudioReceiver] Failed to play media audio:', err);
        });
      }
    });

    // Remove audio elements for participants without media
    const participantSocketIds = new Set(participantsWithMedia.map((p) => p.userId));
    audioElementsRef.current.forEach((audioElement, socketId) => {
      if (!participantSocketIds.has(socketId)) {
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
