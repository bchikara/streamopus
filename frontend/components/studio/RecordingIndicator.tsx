'use client';

import { useRecording } from '@/contexts/RecordingContext';
import { Circle, Pause } from 'lucide-react';
import { useEffect, useState } from 'react';

export default function RecordingIndicator() {
  const { isRecording, recordingState, getRecordingDuration } = useRecording();
  const [duration, setDuration] = useState(0);

  // Update duration every second when recording (freeze when paused)
  useEffect(() => {
    if (recordingState === 'recording') {
      // Update immediately
      setDuration(getRecordingDuration());

      // Then update every second while recording
      const interval = setInterval(() => {
        setDuration(getRecordingDuration());
      }, 1000);
      return () => clearInterval(interval);
    } else if (recordingState === 'paused') {
      // When paused, freeze at current duration
      setDuration(getRecordingDuration());
    } else {
      // Reset to 0 when idle
      setDuration(0);
    }
  }, [recordingState, getRecordingDuration]);

  // Format duration as HH:MM:SS
  const formatDuration = (ms: number) => {
    const seconds = Math.floor(ms / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    if (hours > 0) {
      return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${minutes}:${secs.toString().padStart(2, '0')}`;
  };

  if (!isRecording && recordingState !== 'paused') return null;

  return (
    <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50">
      <div className={`flex items-center gap-3 px-6 py-3 rounded-full backdrop-blur-xl border shadow-2xl transition-all ${
        recordingState === 'paused'
          ? 'bg-yellow-600/20 border-yellow-500/30'
          : 'bg-red-600/20 border-red-500/30'
      }`}>
        {/* Recording Icon with Pulse Animation */}
        <div className="relative flex items-center justify-center">
          <Circle className={`w-3 h-3 fill-current ${
            recordingState === 'paused' ? 'text-yellow-500' : 'text-red-500'
          }`} />
          {recordingState === 'recording' && (
            <>
              <span className="absolute inset-0 rounded-full bg-red-500 opacity-75 animate-ping"></span>
              <span className="absolute inset-0 rounded-full bg-red-500 opacity-50 animate-pulse"></span>
            </>
          )}
        </div>

        {/* Status Text */}
        <div className="flex items-center gap-3">
          <span className={`font-semibold text-sm ${
            recordingState === 'paused' ? 'text-yellow-300' : 'text-red-300'
          }`}>
            {recordingState === 'paused' ? (
              <span className="flex items-center gap-2">
                <Pause className="w-4 h-4" />
                Paused
              </span>
            ) : (
              'Recording'
            )}
          </span>

          {/* Duration */}
          <span className="text-white font-mono text-sm">
            {formatDuration(duration)}
          </span>
        </div>
      </div>
    </div>
  );
}
