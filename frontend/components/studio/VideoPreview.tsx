'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Video, VideoOff, Mic, MicOff } from 'lucide-react';
import VisualEffectsModal from './VisualEffectsModal';
import { startEffectRendering } from '@/lib/videoEffects';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';

interface VideoPreviewProps {
  stream: MediaStream | null;
  cameraEnabled: boolean;
  microphoneEnabled: boolean;
  onToggleCamera: () => void;
  onToggleMicrophone: () => void;
  quality?: string;
}

const EFFECT_STORAGE_KEY = 'opus_video_effect';

export default function VideoPreview({
  stream,
  cameraEnabled,
  microphoneEnabled,
  onToggleCamera,
  onToggleMicrophone,
  quality = 'Auto',
}: VideoPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const backgroundImageRef = useRef<HTMLImageElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const [showEffectsModal, setShowEffectsModal] = useState(false);
  const { settings: mediaSettings, updateSettings: updateMediaSettings } = useMediaSettings();

  // Load effect from MediaSettings context OR localStorage on mount
  const [currentEffect, setCurrentEffect] = useState<{ type: 'blur' | 'background'; value: string | null }>(() => {
    // First try to get from MediaSettings context
    if (mediaSettings.videoEffect) {
      console.log('📹 [VideoPreview] Loaded effect from MediaSettings:', mediaSettings.videoEffect);
      return mediaSettings.videoEffect;
    }

    // Fallback to localStorage
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(EFFECT_STORAGE_KEY);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          console.log('📹 [VideoPreview] Loaded effect from localStorage:', parsed);
          return parsed;
        } catch (error) {
          console.error('Failed to parse saved effect:', error);
        }
      }
    }
    return { type: 'blur', value: '0' };
  });

  // Setup video stream
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (stream) {
      // CRITICAL: Only reassign srcObject if tracks have actually changed
      // This prevents video freeze when stream object reference changes but tracks are the same
      const currentStream = video.srcObject as MediaStream | null;

      if (currentStream) {
        const currentTracks = currentStream.getTracks();
        const newTracks = stream.getTracks();
        const currentTrackIds = currentTracks.map(t => t.id).sort().join(',');
        const newTrackIds = newTracks.map(t => t.id).sort().join(',');

        if (currentTrackIds === newTrackIds) {
          console.log('[VideoPreview] Stream tracks unchanged, skipping srcObject reassignment');
          return;
        }

        console.log('[VideoPreview] Stream tracks changed:', {
          currentTrackCount: currentTracks.length,
          newTrackCount: newTracks.length,
          currentTracks: currentTracks.map(t => ({ id: t.id, kind: t.kind, readyState: t.readyState })),
          newTracks: newTracks.map(t => ({ id: t.id, kind: t.kind, readyState: t.readyState })),
        });
      }

      console.log('[VideoPreview] Setting stream on video element:', {
        streamId: stream.id,
        videoTracks: stream.getVideoTracks().length,
        audioTracks: stream.getAudioTracks().length,
        videoEnabled: stream.getVideoTracks()[0]?.enabled,
      });
      video.srcObject = stream;

      // Ensure video plays
      video.play().catch((error) => {
        console.error('[VideoPreview] Error playing video:', error);
      });
    } else {
      console.log('[VideoPreview] No stream available');
      video.srcObject = null;
    }
  }, [stream]);

  // Apply effects when stream or effect changes
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (!video || !canvas || !stream || !cameraEnabled) {
      // Clear canvas if no stream or camera disabled
      if (canvas && cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
      return;
    }

    const handleLoadedData = async () => {
      if (!canvas || !video) return;

      // Wait for video to have dimensions
      if (video.videoWidth === 0 || video.videoHeight === 0) {
        console.log('[VideoPreview] Waiting for video dimensions...');
        setTimeout(handleLoadedData, 100);
        return;
      }

      console.log('[VideoPreview] Video ready:', {
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        readyState: video.readyState
      });

      // Cleanup previous rendering
      if (cleanupRef.current) {
        cleanupRef.current();
      }

      // Set canvas size to match video dimensions
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      console.log('[VideoPreview] Canvas sized:', canvas.width, 'x', canvas.height);

      // Load background image if needed
      let backgroundImage: HTMLImageElement | undefined;
      if (currentEffect.type === 'background' && currentEffect.value) {
        console.log('[VideoPreview] Loading background image:', currentEffect.value);
        backgroundImage = new Image();
        backgroundImage.crossOrigin = 'anonymous';
        backgroundImage.src = currentEffect.value;
        await new Promise((resolve, reject) => {
          backgroundImage!.onload = resolve;
          backgroundImage!.onerror = reject;
        }).catch(() => {
          console.error('[VideoPreview] Failed to load background image');
          backgroundImage = undefined;
        });
        backgroundImageRef.current = backgroundImage;
      }

      // Start rendering with effect
      console.log('[VideoPreview] Starting effect rendering:', currentEffect);
      cleanupRef.current = startEffectRendering(
        video,
        canvas,
        currentEffect,
        backgroundImage
      );
    };

    if (video.readyState >= 2 && video.videoWidth > 0) {
      console.log('[VideoPreview] Video already ready, starting render');
      handleLoadedData();
    } else {
      console.log('[VideoPreview] Waiting for video to be ready');
      video.addEventListener('loadeddata', handleLoadedData);
      video.addEventListener('loadedmetadata', handleLoadedData);
    }

    return () => {
      video.removeEventListener('loadeddata', handleLoadedData);
      video.removeEventListener('loadedmetadata', handleLoadedData);
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
    };
  }, [stream, cameraEnabled, currentEffect]);

  const handleApplyEffect = (effect: { type: 'blur' | 'background'; value: string | null }) => {
    console.log('📹 [VideoPreview] Applying effect:', effect);
    setCurrentEffect(effect);

    // Save to MediaSettings context (automatically saved to localStorage)
    updateMediaSettings({ videoEffect: effect });

    // Also save to legacy localStorage key for backward compatibility
    if (typeof window !== 'undefined') {
      localStorage.setItem(EFFECT_STORAGE_KEY, JSON.stringify(effect));
    }
  };

  return (
    <div className="relative w-full">
      {/* Video Preview - Dynamic aspect ratio based on camera */}
      <div className="relative w-full min-h-[280px] flex items-center justify-center bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 rounded-2xl overflow-hidden shadow-2xl border border-white/10">
        {/* Hidden video element for source */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="hidden"
        />
        {/* Canvas for effect rendering - object-contain preserves camera's native aspect ratio */}
        <canvas
          ref={canvasRef}
          className={`w-full h-full object-contain scale-x-[-1] ${!cameraEnabled || !stream ? 'hidden' : ''}`}
        />
        {(!cameraEnabled || !stream) && (
          <div className="absolute inset-0 w-full h-full flex flex-col items-center justify-center">
            <div className="w-24 h-24 rounded-full bg-white/5 backdrop-blur-xl border border-white/10 flex items-center justify-center mb-4">
              <VideoOff className="w-12 h-12 text-gray-500" />
            </div>
            <p className="text-gray-400 text-lg font-medium">Camera is off</p>
          </div>
        )}

        {/* Quality & Effects Badges */}
        {cameraEnabled && stream && (
          <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
            <div className="px-3 py-1.5 bg-black/40 backdrop-blur-xl border border-white/10 rounded-lg text-sm text-white font-medium">
              {quality}
            </div>
            <button
              onClick={() => setShowEffectsModal(true)}
              className="px-4 py-1.5 bg-black/40 backdrop-blur-xl border border-white/10 hover:bg-black/60 transition-all rounded-lg text-sm text-white font-medium flex items-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
              </svg>
              Effects
            </button>
          </div>
        )}

        {/* Camera and Mic Controls */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-3">
          {/* Microphone Toggle */}
          <button
            onClick={onToggleMicrophone}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all backdrop-blur-xl border ${
              microphoneEnabled
                ? 'bg-white/10 border-white/20 hover:bg-white/20'
                : 'bg-red-500/80 border-red-500/50 hover:bg-red-600/80'
            }`}
            title={microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
          >
            {microphoneEnabled ? (
              <Mic className="w-5 h-5 text-white" />
            ) : (
              <MicOff className="w-5 h-5 text-white" />
            )}
          </button>

          {/* Camera Toggle */}
          <button
            onClick={onToggleCamera}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all backdrop-blur-xl border ${
              cameraEnabled
                ? 'bg-white/10 border-white/20 hover:bg-white/20'
                : 'bg-red-500/80 border-red-500/50 hover:bg-red-600/80'
            }`}
            title={cameraEnabled ? 'Turn off camera' : 'Turn on camera'}
          >
            {cameraEnabled ? (
              <Video className="w-5 h-5 text-white" />
            ) : (
              <VideoOff className="w-5 h-5 text-white" />
            )}
          </button>
        </div>
      </div>

      {/* Visual Effects Modal */}
      <VisualEffectsModal
        isOpen={showEffectsModal}
        onClose={() => setShowEffectsModal(false)}
        onApplyEffect={handleApplyEffect}
        currentEffect={currentEffect}
        stream={stream}
      />
    </div>
  );
}
