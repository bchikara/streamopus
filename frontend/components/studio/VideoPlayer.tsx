'use client';

import { logger } from '@/lib/logger';
import React, { useEffect, useRef } from 'react';
import { startEffectRendering } from '@/lib/videoEffects';
import { useMediaSettings, type VideoEffect } from '@/contexts/MediaSettingsContext';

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
  muted = true,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const backgroundImageRef = useRef<HTMLImageElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const retryCountRef = useRef<number>(0);
  const retryTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const { settings: mediaSettings } = useMediaSettings();

  const currentEffect: VideoEffect = mediaSettings.videoEffect || { type: 'blur', value: '0' };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    retryCountRef.current = 0;
    if (retryTimeoutRef.current) {
      clearTimeout(retryTimeoutRef.current);
      retryTimeoutRef.current = null;
    }

    if (stream) {
      if (video.srcObject !== stream) {
        const videoTrack = stream.getVideoTracks()[0];

        if (!videoTrack || videoTrack.readyState === 'ended') return;

        video.srcObject = stream;
        video.load();

        const playVideo = async () => {
          try {
            await video.play();
          } catch (error) {
            logger.error('[VideoPlayer] Error playing video:', error);
            setTimeout(async () => {
              try {
                await video.play();
              } catch (retryError) {
                logger.error('[VideoPlayer] Retry failed:', retryError);
              }
            }, 100);
          }
        };

        setTimeout(playVideo, 50);
      }
    } else {
      if (video.srcObject !== null) {
        video.srcObject = null;
      }
    }

    // VideoPlayer always mutes — audio is handled by ParticipantAudioControl
    video.muted = true;
  }, [stream]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (!video || !canvas || !stream) {
      if (canvas && cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
      return;
    }

    const videoTracks = stream.getVideoTracks();
    const hasValidVideoTrack = videoTracks.length > 0 && videoTracks.some((t) => t.readyState === 'live');

    if (!hasValidVideoTrack) {
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const MAX_RETRIES = 30;

    const handleLoadedData = async () => {
      if (!canvas || !video) return;

      if (video.videoWidth === 0 || video.videoHeight === 0) {
        retryCountRef.current++;
        if (retryCountRef.current > MAX_RETRIES) {
          logger.error(`[VideoPlayer] Failed to get video dimensions after ${MAX_RETRIES} retries`);
          retryCountRef.current = 0;
          return;
        }
        retryTimeoutRef.current = setTimeout(handleLoadedData, 100);
        return;
      }

      retryCountRef.current = 0;

      if (cleanupRef.current) {
        cleanupRef.current();
      }

      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;

      let backgroundImage: HTMLImageElement | undefined;
      if (currentEffect.type === 'background' && currentEffect.value) {
        backgroundImage = new Image();
        backgroundImage.crossOrigin = 'anonymous';
        backgroundImage.src = currentEffect.value;
        await new Promise((resolve, reject) => {
          backgroundImage!.onload = resolve;
          backgroundImage!.onerror = reject;
        }).catch(() => {
          logger.error('[VideoPlayer] Failed to load background image');
          backgroundImage = undefined;
        });
        backgroundImageRef.current = backgroundImage;
      }

      cleanupRef.current = startEffectRendering(video, canvas, currentEffect, backgroundImage);
    };

    if (video.readyState >= 2 && video.videoWidth > 0) {
      handleLoadedData();
    } else {
      video.addEventListener('loadeddata', handleLoadedData);
      video.addEventListener('loadedmetadata', handleLoadedData);
      video.addEventListener('canplay', handleLoadedData);
      video.addEventListener('playing', handleLoadedData);

      const fallbackTimeout = setTimeout(() => {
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
      if (retryTimeoutRef.current) {
        clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
    };
  }, [stream, currentEffect]);

  return (
    <>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        className="hidden"
      />
      <canvas
        ref={canvasRef}
        className={className}
        style={{
          transform: mirrored ? 'scaleX(-1)' : 'none',
          pointerEvents: 'none',
        }}
      />
    </>
  );
}
