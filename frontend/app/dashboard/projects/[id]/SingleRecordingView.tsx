'use client';

import React from 'react';
import MinimalMediaPlayer from '@/components/player/MinimalMediaPlayer';
import TranscriptViewer, { type Transcript } from '@/components/transcript/TranscriptViewer';

interface RecordingViewData {
  id: string;
  name: string;
  createdAt?: string;
  duration: number;
  tracks?: Array<{ id: string; type?: string }>;
  transcript?: Transcript;
  transcriptStatus?: 'pending' | 'processing' | 'completed' | 'error';
}

export function SingleRecordingView({ recording, transcriptProgress, queuePosition, onRetryTranscript }: { recording: RecordingViewData; transcriptProgress?: number; queuePosition?: number; onRetryTranscript?: () => void }) {
  const [playerCurrentTime, setPlayerCurrentTime] = React.useState(0);
  const [seekToFn, setSeekToFn] = React.useState<((time: number) => void) | null>(null);

  const formatDate = (dateString: string) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const formatDuration = (seconds: number) => {
    if (!seconds) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const handleSeekRequest = React.useCallback((seekFn: (time: number) => void) => {
    setSeekToFn(() => seekFn);
  }, []);

  const handleWordClick = React.useCallback((timestamp: number) => {
    if (seekToFn) {
      seekToFn(timestamp);
    }
  }, [seekToFn]);

  return (
    <div className="space-y-4">
      {/* Recording Title */}
      <div>
        <h3 className="mb-1 font-display text-xl font-medium tracking-tight text-cue-text">
          {recording.name}
        </h3>
        <p className="text-sm text-cue-muted">
          {recording.createdAt && `Created ${formatDate(recording.createdAt)}`} • {formatDuration(recording.duration)}
        </p>
      </div>

      {/* 50/50 Split: Player & Transcript */}
      <div className="grid grid-cols-2 gap-6">
        {/* Left: Video Player */}
        <div className="flex flex-col">
          <MinimalMediaPlayer
            trackId={recording.tracks?.[0]?.id || ''}
            type={(recording.tracks?.[0]?.type === 'video' ? 'video' : 'audio') as 'video' | 'audio'}
            height="h-[600px]"
            onTimeUpdate={setPlayerCurrentTime}
            onSeekRequest={handleSeekRequest}
            recordingId={recording.id}
          />
        </div>

        {/* Right: Transcript */}
        <div>
          <TranscriptViewer
            recordingId={recording.id}
            transcript={recording.transcript}
            transcriptStatus={recording.transcriptStatus}
            currentTime={playerCurrentTime}
            onWordClick={handleWordClick}
            onRetryTranscript={onRetryTranscript}
            transcriptProgress={transcriptProgress}
            queuePosition={queuePosition}
          />
        </div>
      </div>
    </div>
  );
}
