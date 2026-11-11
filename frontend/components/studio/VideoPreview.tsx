'use client';

import { logger } from '@/lib/logger';

import React, { useEffect, useRef, useState } from 'react';
import { Video, VideoOff, Mic, MicOff, Sparkles } from 'lucide-react';
import VisualEffectsModal from './VisualEffectsModal';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import type { VideoEffect } from '@/types/media';
import { isPlayInterrupted } from '@/lib/media/isPlayInterrupted';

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
  const [showEffectsModal, setShowEffectsModal] = useState(false);
  const { settings: mediaSettings, updateSettings: updateMediaSettings } = useMediaSettings();

  // Load effect from MediaSettings context OR localStorage on mount
  const [currentEffect, setCurrentEffect] = useState<VideoEffect>(() => {
    // First try to get from MediaSettings context
    if (mediaSettings.videoEffect) {
      return mediaSettings.videoEffect;
    }

    // Fallback to localStorage
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(EFFECT_STORAGE_KEY);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          return parsed;
        } catch (error) {
          logger.error('Failed to parse saved effect:', error);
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
          return;
        }

      }

      video.srcObject = stream;

      // Ensure video plays
      video.play().catch((error) => {
        if (!isPlayInterrupted(error)) logger.error('[VideoPreview] Error playing video:', error);
      });
    } else {
      video.srcObject = null;
    }
  }, [stream]);

  // Effect preview is intentionally not rendered here. The selected effect is saved
  // to MediaSettings and applied at the source by LiveKit's track processor when
  // the user joins the session. Running MediaPipe in the preview was the cause of
  // pixelated edges and lag, and the result wasn't what other participants saw.

  const handleApplyEffect = (effect: VideoEffect) => {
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
      <div className="relative aspect-video w-full flex items-center justify-center bg-cue-raised rounded-cue-xl overflow-hidden border border-white/[0.08]">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-cover scale-x-[-1] ${!cameraEnabled || !stream ? 'hidden' : ''}`}
        />
        {(!cameraEnabled || !stream) && (
          <div className="absolute inset-0 w-full h-full flex flex-col items-center justify-center">
            <div className="w-20 h-20 rounded-full bg-white/[0.04] border border-white/[0.08] flex items-center justify-center mb-3">
              <VideoOff className="w-9 h-9 text-cue-faint" strokeWidth={1.5} />
            </div>
            <p className="text-cue-muted text-sm font-medium">Camera is off</p>
          </div>
        )}

        {/* Quality & Effects Badges */}
        {cameraEnabled && stream && (
          <div className="absolute top-3 left-3 right-3 flex items-center justify-between">
            <div className="px-2.5 py-1 bg-black/45 backdrop-blur-md border border-white/12 rounded-cue text-xs font-medium text-white">
              {quality}
            </div>
            <button
              onClick={() => setShowEffectsModal(true)}
              className="px-3 py-1.5 bg-black/45 backdrop-blur-md border border-white/12 hover:bg-black/65 transition-all rounded-cue text-xs font-medium text-white flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Effects
            </button>
          </div>
        )}

        {/* Camera and Mic Controls — neutral glass; muted = lime ring (on-theme,
            not a harsh red), off-camera = subtle filled, never bright red */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-3">
          <button
            onClick={onToggleMicrophone}
            className={`w-11 h-11 rounded-full flex items-center justify-center transition-all backdrop-blur-md border ${
              microphoneEnabled
                ? 'bg-black/45 border-white/15 text-white hover:bg-black/60'
                : 'bg-white/90 border-transparent text-cue-bg hover:bg-white'
            }`}
            title={microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
          >
            {microphoneEnabled ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
          </button>
          <button
            onClick={onToggleCamera}
            className={`w-11 h-11 rounded-full flex items-center justify-center transition-all backdrop-blur-md border ${
              cameraEnabled
                ? 'bg-black/45 border-white/15 text-white hover:bg-black/60'
                : 'bg-white/90 border-transparent text-cue-bg hover:bg-white'
            }`}
            title={cameraEnabled ? 'Turn off camera' : 'Turn on camera'}
          >
            {cameraEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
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
