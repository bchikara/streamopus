'use client';

import React from 'react';

interface TimelineTrack {
  id: string;
  name: string;
  type: string;
  url: string;
  duration: number;
  speakerName?: string;
  status?: string;
  hidden?: boolean;
  targetLanguage?: string;
  voiceId?: string;
  waveformData?: number[];
}

interface TimelineProps {
  duration: number;
  currentTime: number;
  tracks: TimelineTrack[];
  onSeek: (time: number) => void;
  zoom?: number;
  selectedTracks?: string[];
}

export default function Timeline({
  duration: _duration,
  currentTime: _currentTime,
  tracks: _tracks,
  onSeek: _onSeek,
  zoom: _zoom,
  selectedTracks: _selectedTracks,
}: TimelineProps) {
  return (
    <div className="w-full h-32 bg-gray-900 border-t border-white/10 p-4">
      <div className="text-white text-sm mb-2">Timeline (Coming Soon)</div>
      <div className="w-full h-16 bg-gray-800 rounded-lg flex items-center justify-center text-gray-500">
        Timeline component will display tracks and waveforms here
      </div>
    </div>
  );
}
