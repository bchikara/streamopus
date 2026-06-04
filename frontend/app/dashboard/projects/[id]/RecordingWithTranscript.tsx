'use client';

import { SingleRecordingView } from './SingleRecordingView';
import type { Transcript } from '@/components/transcript/TranscriptViewer';

interface RecordingItem {
  id: string;
  name: string;
  createdAt?: string;
  duration: number;
  tracks?: Array<{ id: string; type?: string }>;
  transcript?: Transcript;
  transcriptStatus?: 'pending' | 'processing' | 'completed' | 'error';
}

export function RecordingWithTranscript({ recordings, transcriptProgress, queuePositions, onRetryTranscript }: { recordings: RecordingItem[]; transcriptProgress: Record<string, number>; queuePositions?: Record<string, { position: number; type: 'transcription' | 'translation' }>; onRetryTranscript?: (recordingId: string) => void }) {
  return (
    <div className="space-y-8">
      {recordings.map((recording: RecordingItem) => (
        <SingleRecordingView
          key={recording.id}
          recording={recording}
          transcriptProgress={transcriptProgress[recording.id]}
          queuePosition={queuePositions?.[recording.id]?.type === 'transcription' ? queuePositions[recording.id].position : undefined}
          onRetryTranscript={() => onRetryTranscript?.(recording.id)}
        />
      ))}
    </div>
  );
}
