'use client';

import React, { useState } from 'react';
import { Video, Music, Download, Trash2, FileText, Mic, Loader2, AlertCircle, Check } from 'lucide-react';

export interface Track {
  id: string;
  name: string;
  type: 'video' | 'audio';
  url: string;
  duration: number;
  status: 'ready' | 'processing' | 'error';
  waveformData?: number[];
  transcript?: {
    text: string;
    status: 'ready' | 'processing' | 'error';
  };
  aiVoice?: {
    url: string;
    status: 'ready' | 'processing' | 'error';
  };
}

interface TrackSelectorProps {
  tracks: Track[];
  selectedTrack: Track | null;
  onSelectTrack: (track: Track) => void;
  onGenerateTranscript?: (trackId: string) => void;
  onGenerateAIVoice?: (trackId: string) => void;
  onDownloadTrack?: (trackId: string) => void;
  onDeleteTrack?: (trackId: string) => void;
  isGeneratingTranscript?: Record<string, boolean>;
  isGeneratingAIVoice?: Record<string, boolean>;
}

export default function TrackSelector({
  tracks,
  selectedTrack,
  onSelectTrack,
  onGenerateTranscript,
  onGenerateAIVoice,
  onDownloadTrack,
  onDeleteTrack,
  isGeneratingTranscript = {},
  isGeneratingAIVoice = {},
}: TrackSelectorProps) {
  const [expandedTrack, setExpandedTrack] = useState<string | null>(null);

  const getTrackIcon = (type: 'video' | 'audio') => {
    return type === 'video' ? (
      <Video className="w-5 h-5 text-blue-500" />
    ) : (
      <Music className="w-5 h-5 text-green-500" />
    );
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'ready':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 rounded">
            <Check className="w-3 h-3" />
            Ready
          </span>
        );
      case 'processing':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-400 rounded">
            <Loader2 className="w-3 h-3 animate-spin" />
            Processing
          </span>
        );
      case 'error':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 rounded">
            <AlertCircle className="w-3 h-3" />
            Error
          </span>
        );
      default:
        return null;
    }
  };

  const formatDuration = (seconds: number): string => {
    if (!seconds || seconds === 0) return '--:--';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const toggleExpand = (trackId: string) => {
    setExpandedTrack(expandedTrack === trackId ? null : trackId);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
          Tracks ({tracks.length})
        </h3>
      </div>

      {tracks.length === 0 ? (
        <div className="p-8 text-center border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg">
          <Music className="w-12 h-12 mx-auto mb-3 text-gray-400" />
          <p className="text-gray-600 dark:text-gray-400">No tracks available</p>
          <p className="text-sm text-gray-500 dark:text-gray-500 mt-1">
            Upload a video or audio file to get started
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {tracks.map((track) => {
            const isSelected = selectedTrack?.id === track.id;
            const isExpanded = expandedTrack === track.id;
            const hasTranscript = track.transcript?.status === 'ready';
            const canGenerateAIVoice = hasTranscript && !track.aiVoice;
            const isTranscribing = isGeneratingTranscript[track.id] || track.transcript?.status === 'processing';
            const isGeneratingVoice = isGeneratingAIVoice[track.id] || track.aiVoice?.status === 'processing';

            return (
              <div
                key={track.id}
                className={`
                  border rounded-lg transition-all
                  ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                  }
                `}
              >
                {/* Track Header */}
                <div
                  className="p-4 cursor-pointer"
                  onClick={() => onSelectTrack(track)}
                >
                  <div className="flex items-start gap-3">
                    {/* Icon */}
                    <div className="flex-shrink-0 mt-0.5">
                      {getTrackIcon(track.type)}
                    </div>

                    {/* Track Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <h4 className="font-medium text-gray-900 dark:text-white truncate">
                            {track.name}
                          </h4>
                          <div className="flex items-center gap-2 mt-1 text-sm text-gray-500 dark:text-gray-400">
                            <span className="capitalize">{track.type}</span>
                            <span>•</span>
                            <span>{formatDuration(track.duration)}</span>
                          </div>
                        </div>

                        {/* Status */}
                        <div className="flex-shrink-0">
                          {getStatusBadge(track.status)}
                        </div>
                      </div>

                      {/* Track Features (if available) */}
                      {(hasTranscript || track.aiVoice) && (
                        <div className="flex items-center gap-2 mt-2">
                          {hasTranscript && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400 rounded">
                              <FileText className="w-3 h-3" />
                              Transcript
                            </span>
                          )}
                          {track.aiVoice?.status === 'ready' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400 rounded">
                              <Mic className="w-3 h-3" />
                              AI Voice
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Track Actions (expandable) */}
                {track.status === 'ready' && (
                  <div className="border-t border-gray-200 dark:border-gray-700 px-4 py-2">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleExpand(track.id);
                      }}
                      className="text-sm text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 font-medium"
                    >
                      {isExpanded ? 'Hide Actions' : 'Show Actions'}
                    </button>

                    {isExpanded && (
                      <div className="mt-3 space-y-2">
                        {/* Generate Transcript */}
                        {!hasTranscript && onGenerateTranscript && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onGenerateTranscript(track.id);
                            }}
                            disabled={isTranscribing}
                            className="w-full flex items-center gap-2 px-3 py-2 text-sm border border-purple-300 dark:border-purple-600 text-purple-700 dark:text-purple-300 rounded-lg hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {isTranscribing ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                Generating Transcript...
                              </>
                            ) : (
                              <>
                                <FileText className="w-4 h-4" />
                                Generate Transcript
                              </>
                            )}
                          </button>
                        )}

                        {/* Generate AI Voice */}
                        {canGenerateAIVoice && onGenerateAIVoice && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onGenerateAIVoice(track.id);
                            }}
                            disabled={isGeneratingVoice}
                            className="w-full flex items-center gap-2 px-3 py-2 text-sm border border-indigo-300 dark:border-indigo-600 text-indigo-700 dark:text-indigo-300 rounded-lg hover:bg-indigo-50 dark:hover:bg-indigo-900/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {isGeneratingVoice ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                Generating AI Voice...
                              </>
                            ) : (
                              <>
                                <Mic className="w-4 h-4" />
                                Generate AI Voice
                              </>
                            )}
                          </button>
                        )}

                        {/* Download Track */}
                        {onDownloadTrack && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onDownloadTrack(track.id);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                          >
                            <Download className="w-4 h-4" />
                            Download Track
                          </button>
                        )}

                        {/* Delete Track */}
                        {onDeleteTrack && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if (window.confirm(`Are you sure you want to delete "${track.name}"?`)) {
                                onDeleteTrack(track.id);
                              }
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-sm border border-red-300 dark:border-red-600 text-red-700 dark:text-red-300 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                            Delete Track
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
