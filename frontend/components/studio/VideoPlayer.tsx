'use client';

import React, { useEffect, useRef } from 'react';
import { startEffectRendering } from '@/lib/videoEffects';
import { useMediaSettings, type VideoEffect } from '@/contexts/MediaSettingsContext';

interface VideoPlayerProps {
  stream: MediaStream | null;
  mirrored?: boolean;
  className?: string;
  muted?: boolean; // DEPRECATED: VideoPlayer now always mutes audio (kept for backward compatibility)
  volume?: number; // DEPRECATED: Audio handled by ParticipantAudioControl (kept for backward compatibility)
  volumeMuted?: boolean; // DEPRECATED: Audio handled by ParticipantAudioControl (kept for backward compatibility)
}

export default function VideoPlayer({
  stream,
  mirrored = false, // Default to false - only local video should be mirrored
  className = '',
  muted = true, // DEPRECATED: Not used anymore, kept for backward compatibility
  volume = 100, // DEPRECATED: Not used anymore, kept for backward compatibility
  volumeMuted = false, // DEPRECATED: Not used anymore, kept for backward compatibility
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const backgroundImageRef = useRef<HTMLImageElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const { settings: mediaSettings } = useMediaSettings();

  // Get current effect from MediaSettings - default to blur:0 (no blur) like VideoPreview
  const currentEffect: VideoEffect = mediaSettings.videoEffect || { type: 'blur', value: '0' };

  // Debug mirroring
  useEffect(() => {
    if (stream) {
      console.log('🪞 [VideoPlayer] Mirroring config:', {
        streamId: stream.id,
        mirrored,
        transform: mirrored ? 'scaleX(-1)' : 'none',
      });
    }
  }, [stream, mirrored]);

  // Setup video stream
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (stream) {
      // Only set srcObject if it's different to avoid interrupting playback
      if (video.srcObject !== stream) {
        // DEBUG: Log stream track details
        const videoTracks = stream.getVideoTracks();
        const videoTrack = videoTracks[0];

        // Early exit if no video tracks or track is ended
        if (!videoTrack || videoTrack.readyState === 'ended') {
          if (videoTrack?.readyState === 'ended') {
            console.warn('⚠️ [VideoPlayer] Video track is ENDED/STOPPED! Skipping stream setup.');
          }
          return; // Don't try to play streams without valid tracks
        }

        const settings = videoTrack?.getSettings();
        console.log('📹 [VideoPlayer] Setting stream on video element', {
          streamId: stream.id,
          videoTracksCount: videoTracks.length,
          trackReadyState: videoTrack?.readyState,  // Check if track is 'live' or 'ended'
          trackEnabled: videoTrack?.enabled,
          videoTrackSettings: settings,
          trackWidth: settings?.width,
          trackHeight: settings?.height,
          frameRate: settings?.frameRate,
        });

        video.srcObject = stream;

        // Ensure video plays immediately after setting stream
        video.play().catch((error) => {
          console.error('📹 [VideoPlayer] Error playing video:', error);
        });
      }
    } else {
      if (video.srcObject !== null) {
        console.log('📹 [VideoPlayer] Clearing stream from video element');
        video.srcObject = null;
      }
    }

    // ✅ FIX: VideoPlayer should NEVER play audio - ParticipantAudioControl handles all audio playback
    // This prevents double audio (VideoPlayer + ParticipantAudioControl both playing)
    // VideoPlayer is only for VIDEO display, audio is handled separately for mixing
    video.muted = true;

    console.log('🔇 [VideoPlayer] Video element muted (audio handled by ParticipantAudioControl)', {
      streamId: stream.id,
      videoTracks: stream.getVideoTracks().length,
      audioTracks: stream.getAudioTracks().length,
    });
  }, [stream]); // ✅ Only depend on stream, not muted/volume/volumeMuted since we always mute

  // Apply effects when stream or effect changes
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (!video || !canvas || !stream) {
      // Clear canvas if no stream
      if (canvas && cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
      return;
    }

    const handleLoadedData = async () => {
      if (!canvas || !video) {
        console.log('❌ [VideoPlayer] Missing canvas or video element');
        return;
      }

      // Wait for video to have dimensions
      if (video.videoWidth === 0 || video.videoHeight === 0) {
        console.log('⏳ [VideoPlayer] Waiting for video dimensions... readyState:', video.readyState);
        setTimeout(handleLoadedData, 100);
        return;
      }

      console.log('✅ [VideoPlayer] Video ready:', {
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        readyState: video.readyState,
        paused: video.paused,
        currentTime: video.currentTime,
        effect: currentEffect
      });

      // Cleanup previous rendering
      if (cleanupRef.current) {
        cleanupRef.current();
      }

      // Set canvas size to match video dimensions
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      console.log('📹 [VideoPlayer] Canvas sized:', canvas.width, 'x', canvas.height);

      // Load background image if needed
      let backgroundImage: HTMLImageElement | undefined;
      if (currentEffect.type === 'background' && currentEffect.value) {
        console.log('📹 [VideoPlayer] Loading background image:', currentEffect.value);
        backgroundImage = new Image();
        backgroundImage.crossOrigin = 'anonymous';
        backgroundImage.src = currentEffect.value;
        await new Promise((resolve, reject) => {
          backgroundImage!.onload = resolve;
          backgroundImage!.onerror = reject;
        }).catch(() => {
          console.error('📹 [VideoPlayer] Failed to load background image');
          backgroundImage = undefined;
        });
        backgroundImageRef.current = backgroundImage;
      }

      // Start rendering with effect
      console.log('📹 [VideoPlayer] Starting effect rendering');
      cleanupRef.current = startEffectRendering(
        video,
        canvas,
        currentEffect,
        backgroundImage
      );
    };

    if (video.readyState >= 2 && video.videoWidth > 0) {
      console.log('📹 [VideoPlayer] Video already ready, starting render immediately');
      handleLoadedData();
    } else {
      console.log('📹 [VideoPlayer] Waiting for video to be ready, readyState:', video.readyState);
      video.addEventListener('loadeddata', handleLoadedData);
      video.addEventListener('loadedmetadata', handleLoadedData);
      video.addEventListener('canplay', handleLoadedData);
      video.addEventListener('playing', handleLoadedData);

      // Fallback: Force start after 1 second even if events don't fire
      const fallbackTimeout = setTimeout(() => {
        console.log('⚠️ [VideoPlayer] Fallback timeout - forcing render start');
        handleLoadedData();
      }, 1000);

      return () => {
        clearTimeout(fallbackTimeout);
      };
    }

    return () => {
      video.removeEventListener('loadeddata', handleLoadedData);
      video.removeEventListener('loadedmetadata', handleLoadedData);
      video.removeEventListener('canplay', handleLoadedData);
      video.removeEventListener('playing', handleLoadedData);
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
    };
  }, [stream, currentEffect]);

  return (
    <>
      {/* Hidden video element for source - same as VideoPreview */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        className="hidden"
      />
      {/* Canvas for rendering - always show, same as VideoPreview */}
      <canvas
        ref={canvasRef}
        className={className}
        style={{
          transform: mirrored ? 'scaleX(-1)' : 'none',
          pointerEvents: 'none', // Let hover events pass through to parent
        }}
      />
    </>
  );
}
