'use client';

import { useEffect, useRef } from 'react';
import type { Participant } from '@/types/studio';

interface VideoTileProps {
  participant?: Participant;
  localStream?: MediaStream | null;
  isLocal?: boolean;
  userName?: string;
  isCameraOn?: boolean;
  isMicOn?: boolean;
  isHost?: boolean;
  className?: string;
}

export default function VideoTile({
  participant,
  localStream,
  isLocal = false,
  userName,
  isCameraOn = true,
  isMicOn = true,
  isHost = false,
  className = '',
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  // Set video stream
  useEffect(() => {
    if (!videoRef.current) return;

    if (isLocal && localStream) {
      videoRef.current.srcObject = localStream;
    } else if (participant?.stream) {
      videoRef.current.srcObject = participant.stream;
    }
  }, [isLocal, localStream, participant?.stream]);

  const displayName = participant?.userName || userName || 'Unknown';
  const showVideo = isLocal ? isCameraOn : participant?.isCameraOn;
  const showMicIndicator = isLocal ? isMicOn : participant?.isMicOn;

  return (
    <div className={`relative bg-gray-800 rounded-lg overflow-hidden ${className}`}>
      {/* Video element */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isLocal}
        className={`w-full h-full object-cover ${showVideo ? 'block' : 'hidden'}`}
      />

      {/* Avatar fallback when camera is off */}
      {!showVideo && (
        <div className="absolute inset-0 flex items-center justify-center bg-gray-900">
          <div
            className={`w-24 h-24 rounded-full flex items-center justify-center text-white text-3xl font-bold ${
              isHost ? 'bg-blue-600' : 'bg-green-600'
            }`}
          >
            {displayName[0]?.toUpperCase()}
          </div>
        </div>
      )}

      {/* Bottom overlay with name and indicators */}
      <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <span className="text-white font-medium">
              {displayName}
              {isLocal && ' (You)'}
              {isHost && ' (Host)'}
            </span>
          </div>

          {/* Mic indicator */}
          <div className="flex items-center space-x-2">
            {!showMicIndicator && (
              <div className="bg-red-600 rounded-full p-1.5">
                <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M7 4a3 3 0 016 0v4a3 3 0 11-6 0V4z" />
                  <path d="M5.5 9.643a.75.75 0 00-1.5 0V10c0 3.06 2.29 5.585 5.25 5.954V17.5h-1.5a.75.75 0 000 1.5h4.5a.75.75 0 000-1.5h-1.5v-1.546A6.001 6.001 0 0016 10v-.357a.75.75 0 00-1.5 0V10a4.5 4.5 0 01-9 0v-.357z" />
                  <line x1="4" y1="4" x2="16" y2="16" stroke="currentColor" strokeWidth="2" />
                </svg>
              </div>
            )}

            {/* Hand raised indicator */}
            {participant?.isHandRaised && (
              <div className="bg-yellow-500 rounded-full p-1.5">
                <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M10 2a1 1 0 011 1v7.586l2.293-2.293a1 1 0 011.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L9 10.586V3a1 1 0 011-1z" />
                </svg>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Connection quality indicator (optional - can add later) */}
      {participant && (
        <div className="absolute top-4 right-4">
          <div className="flex space-x-1">
            <div className="w-1 h-3 bg-green-500 rounded"></div>
            <div className="w-1 h-4 bg-green-500 rounded"></div>
            <div className="w-1 h-5 bg-green-500 rounded"></div>
          </div>
        </div>
      )}
    </div>
  );
}
