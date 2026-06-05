'use client';

import React from 'react';
import MediaPlayer from '@/components/player/MediaPlayer';

interface Recording {
  id: string;
  name: string;
  videoUrl?: string;
  tracks?: Array<{
    id: string;
    type: string;
    url: string;
  }>;
}

interface VideoPlayerProps {
  recording: Recording;
  currentTime: number;
  isPlaying: boolean;
  onTimeUpdate: (time: number) => void;
  onDurationChange: (duration: number) => void;
  onPlayPause: () => void;
}

export default function VideoPlayer({
  recording,
  currentTime: _currentTime,
  isPlaying: _isPlaying,
  onTimeUpdate: _onTimeUpdate,
  onDurationChange: _onDurationChange,
  onPlayPause: _onPlayPause,
}: VideoPlayerProps) {
  // Find video track (first track with type='video')
  const videoTrack = recording?.tracks?.find((t) => t.type === 'video');
  const audioTrack = recording?.tracks?.find((t) => t.type === 'audio');

  // Use video track if available, otherwise use first audio track
  const displayTrack = videoTrack || audioTrack;
  const trackId = displayTrack?.id || '';
  const mediaType = displayTrack?.type || 'audio';


  return (
    <div className="w-full h-full">
      {displayTrack ? (
        <MediaPlayer
          trackId={trackId}
          type={mediaType as 'video' | 'audio'}
          className="w-full h-full"
        />
      ) : (
        <div className="w-full h-full bg-gray-900 flex items-center justify-center">
          <div className="text-center text-gray-400">
            <p className="mb-2">No media file available</p>
            <p className="text-sm">This recording doesn't have a playable file.</p>
          </div>
        </div>
      )}
    </div>
  );
}
