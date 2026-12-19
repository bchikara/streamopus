'use client';

import { logger } from '@/lib/logger';

import React, { useEffect, useRef, useState } from 'react';
import { Video, VideoOff, Mic, MicOff, Sparkles } from 'lucide-react';
import { TilePhoto } from '@/components/studio/TilePhoto';
import dynamic from 'next/dynamic';

// Loaded the first time someone opens Effects, not with the green room.
const VisualEffectsModal = dynamic(() => import('./VisualEffectsModal'), { ssr: false });
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import type { VideoEffect } from '@/types/media';
import { isPlayInterrupted } from '@/lib/media/isPlayInterrupted';
import { useSelfMirror } from '@/hooks/useSelfMirror';

function PreviewToggle({ on, onClick, label, icon }: { on: boolean; onClick: () => void; label: string; icon: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} aria-pressed={!on}
      className={`grid h-11 w-11 place-items-center rounded-full border-[1.5px] border-black transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${on ? 'bg-white text-black hover:bg-[#F6F7F8]' : 'bg-[#FF3B1F] text-black'}`}>
      {icon}
    </button>
  );
}

interface VideoPreviewProps {
  stream: MediaStream | null;
  cameraEnabled: boolean;
  microphoneEnabled: boolean;
  onToggleCamera: () => void;
  onToggleMicrophone: () => void;
  quality?: string;
  /** Their photo, shown while the camera is off the way their tile will show it. */
  photo?: string | null;
}

export default function VideoPreview({
  stream,
  cameraEnabled,
  microphoneEnabled,
  onToggleCamera,
  onToggleMicrophone,
  quality = 'Auto',
  photo,
}: VideoPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [showEffectsModal, setShowEffectsModal] = useState(false);
  const { settings: mediaSettings, updateSettings: updateMediaSettings } = useMediaSettings();
  // Same choice as in the studio (camera menu > Mirror my view), so the preview never disagrees with the call.
  const [mirror] = useSelfMirror();

  const currentEffect: VideoEffect = mediaSettings.videoEffect ?? { type: 'blur', value: '0' };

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

  // Saved in MediaSettings (remembered on this device); the preview above and the studio both follow it.
  const handleApplyEffect = (effect: VideoEffect) => updateMediaSettings({ videoEffect: effect });

  return (
    <div className="relative w-full">
      {/* Video Preview - Dynamic aspect ratio based on camera */}
      {/* The picture stays dark like every video tile; the buttons on it match the studio dock (off = red), as in Meet's pre-join. */}
      <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-[#14161A]">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-cover ${mirror ? 'scale-x-[-1]' : ''} ${!cameraEnabled || !stream ? 'hidden' : ''}`}
        />
        {(!cameraEnabled || !stream) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div className="mb-3 grid h-20 w-20 place-items-center overflow-hidden rounded-full bg-white/10">
              <TilePhoto src={photo} fallback={<VideoOff className="h-9 w-9 text-white/70" strokeWidth={1.5} aria-hidden="true" />} />
            </div>
            <p className="text-[14px] font-medium text-white/80">Camera is off</p>
          </div>
        )}

        {cameraEnabled && stream && (
          <div className="absolute left-3 right-3 top-3 flex items-center justify-between">
            <span className="rounded-full bg-black/75 px-2.5 py-1 text-[12px] font-medium text-white">{quality}</span>
            <button type="button" onClick={() => setShowEffectsModal(true)}
              className="flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-medium text-black hover:bg-[#F6F7F8] max-sm:min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Effects
            </button>
          </div>
        )}

        <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3">
          <PreviewToggle on={microphoneEnabled} onClick={onToggleMicrophone} label={microphoneEnabled ? 'Mute your mic' : 'Unmute your mic'}
            icon={microphoneEnabled ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />} />
          <PreviewToggle on={cameraEnabled} onClick={onToggleCamera} label={cameraEnabled ? 'Turn off your camera' : 'Turn on your camera'}
            icon={cameraEnabled ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />} />
        </div>
      </div>

      {/* Visual Effects Modal */}
      {showEffectsModal && <VisualEffectsModal
        isOpen={showEffectsModal}
        onClose={() => setShowEffectsModal(false)}
        onApplyEffect={handleApplyEffect}
        currentEffect={currentEffect}
        stream={stream}
      />}
    </div>
  );
}
