'use client';

import { SingleRecordingView } from './SingleRecordingView';

export function RecordingWithTranscript({ recordings, transcriptProgress, queuePositions, onRetryTranscript }: { recordings: any[]; transcriptProgress: Record<string, number>; queuePositions?: Record<string, { position: number; type: 'transcription' | 'translation' }>; onRetryTranscript?: (recordingId: string) => void }) {
  return (
    <div className="space-y-8">
      {recordings.map((recording: any) => (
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
