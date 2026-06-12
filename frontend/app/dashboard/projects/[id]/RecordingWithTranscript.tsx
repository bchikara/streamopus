'use client';

import { useState } from 'react';
import { ChevronRight, Video, Loader2, CheckCircle2, AlertCircle, FileText } from 'lucide-react';
import { SingleRecordingView } from './SingleRecordingView';
import { API_BASE_URL } from '@/lib/api-config';
import type { Transcript } from '@/components/transcript/TranscriptViewer';

interface RecordingItem {
  id: string;
  name: string;
  createdAt?: string;
  duration: number;
  thumbnail?: string;
  tracks?: Array<{ id: string; type?: string }>;
  transcript?: Transcript;
  transcriptStatus?: 'pending' | 'processing' | 'completed' | 'error';
}

// "Made for You" rows — same compact-accordion pattern as the Recordings tab,
// but the expanded body is the recording's transcript (the AI surface).
export function RecordingWithTranscript({
  recordings, transcriptProgress, queuePositions, onRetryTranscript,
}: {
  recordings: RecordingItem[];
  transcriptProgress: Record<string, number>;
  queuePositions?: Record<string, { position: number; type: 'transcription' | 'translation' }>;
  onRetryTranscript?: (recordingId: string) => void;
}) {
  // Auto-expand when there's only one, like the Recordings accordion.
  const [expandedId, setExpandedId] = useState<string | null>(recordings.length === 1 ? recordings[0].id : null);

  const statusLabel = (r: RecordingItem) => {
    if (r.transcript || r.transcriptStatus === 'completed') return { icon: <CheckCircle2 size={13} />, text: 'Transcript ready', cls: 'text-cue-success' };
    if (r.transcriptStatus === 'processing' || queuePositions?.[r.id]?.type === 'transcription') return { icon: <Loader2 size={13} className="animate-spin" />, text: 'Transcribing…', cls: 'text-cue-lime' };
    if (r.transcriptStatus === 'error') return { icon: <AlertCircle size={13} />, text: 'Transcript failed', cls: 'text-cue-danger' };
    return { icon: <FileText size={13} />, text: 'Transcript', cls: 'text-cue-muted' };
  };

  return (
    <div className="space-y-2">
      {recordings.map((recording) => {
        const isExpanded = expandedId === recording.id;
        const s = statusLabel(recording);
        const thumb = recording.thumbnail
          ? (recording.thumbnail.startsWith('http') ? recording.thumbnail : `${API_BASE_URL}${recording.thumbnail}`)
          : null;
        return (
          <div
            key={recording.id}
            className={`overflow-hidden rounded-cue-lg border transition-colors ${isExpanded ? 'border-cue-lime/25 bg-cue-surface' : 'border-white/[0.08] bg-cue-surface hover:border-white/[0.16] hover:bg-white/[0.06]'}`}
          >
            <button
              onClick={() => setExpandedId(isExpanded ? null : recording.id)}
              className="group flex w-full items-center gap-4 px-4 py-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/30"
            >
              <ChevronRight size={16} className={`flex-shrink-0 text-cue-faint transition-transform ${isExpanded ? 'rotate-90 text-cue-lime' : ''}`} />
              <span className="grid h-9 w-9 flex-shrink-0 place-items-center overflow-hidden rounded-cue bg-cue-raised text-cue-muted">
                {thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element -- small dynamic poster frame
                  <img src={thumb} alt="" className="h-full w-full object-cover" />
                ) : (
                  <Video size={16} strokeWidth={1.75} />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-cue-text transition-colors group-hover:text-cue-lime">{recording.name}</span>
              </span>
              <span className={`hidden items-center gap-1.5 text-xs sm:flex ${s.cls}`}>{s.icon} {s.text}</span>
            </button>

            {isExpanded && (
              <div className="border-t border-white/[0.06] p-4">
                <SingleRecordingView
                  recording={recording}
                  transcriptProgress={transcriptProgress[recording.id]}
                  queuePosition={queuePositions?.[recording.id]?.type === 'transcription' ? queuePositions[recording.id].position : undefined}
                  onRetryTranscript={() => onRetryTranscript?.(recording.id)}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
