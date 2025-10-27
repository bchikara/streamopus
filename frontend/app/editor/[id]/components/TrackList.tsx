'use client';

import React, { useEffect, useState } from 'react';
import { Download, FileAudio, FileVideo, Loader2 } from 'lucide-react';
import { useSocket } from '@/contexts/SocketContext';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

interface TrackListProps {
  tracks: any[];
  selectedTracks?: string[];
  onToggleTrack?: (trackId: string) => void;
  onRefetch?: () => void;
}

export default function TrackList({
  tracks,
  selectedTracks = [],
  onToggleTrack,
  onRefetch,
}: TrackListProps) {
  const { onAudioExtractionComplete, onAudioExtractionError } = useSocket();
  const [showSnackbar, setShowSnackbar] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState('');

  // Debug: Log all tracks
  console.log('🎵 TrackList rendered with tracks:', tracks.map(t => ({
    id: t.id,
    name: t.name,
    type: t.type,
    hidden: t.hidden
  })));

  // Listen for audio extraction complete events
  useEffect(() => {
    const cleanupComplete = onAudioExtractionComplete((data) => {
      console.log('🎉 Audio extraction complete:', data);

      // Show snackbar notification
      setSnackbarMessage(`Audio extraction complete for ${data.track.name}`);
      setShowSnackbar(true);

      // Hide snackbar after 5 seconds
      setTimeout(() => {
        setShowSnackbar(false);
      }, 5000);

      // Refresh project data to get updated track
      if (onRefetch) {
        onRefetch();
      }
    });

    const cleanupError = onAudioExtractionError((data) => {
      console.error('❌ Audio extraction error:', data);

      // Show error snackbar
      setSnackbarMessage(`Audio extraction failed: ${data.error}`);
      setShowSnackbar(true);

      // Hide snackbar after 5 seconds
      setTimeout(() => {
        setShowSnackbar(false);
      }, 5000);

      // Refresh project data to get error status
      if (onRefetch) {
        onRefetch();
      }
    });

    // Cleanup listeners on unmount
    return () => {
      cleanupComplete();
      cleanupError();
    };
  }, [onAudioExtractionComplete, onAudioExtractionError, onRefetch]);

  const handleDownload = async (track: any, e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent track selection

    try {
      const response = await fetch(`${API_BASE_URL}/api/upload/download/${track.id}`, {
        method: 'GET',
        credentials: 'include',
      });

      if (!response.ok) {
        throw new Error('Download failed');
      }

      // Create blob from response
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);

      // Create temporary link and trigger download
      const a = document.createElement('a');
      a.href = url;
      a.download = track.name || `track_${track.id}.${track.type === 'video' ? 'mp4' : 'mp3'}`;
      document.body.appendChild(a);
      a.click();

      // Cleanup
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (error) {
      console.error('Failed to download track:', error);
      alert('Failed to download track. Please try again.');
    }
  };

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Filter out hidden tracks (e.g., video tracks used only for playback)
  // For old tracks without 'hidden' field: hide video tracks, show audio tracks
  const visibleTracks = tracks.filter((track) => {
    console.log('🔍 Track filter:', {
      id: track.id,
      name: track.name,
      type: track.type,
      hidden: track.hidden,
      hiddenType: typeof track.hidden
    });

    // If hidden field exists, use it
    if (track.hidden !== undefined) {
      return !track.hidden;
    }
    // For old tracks: hide video tracks, show audio tracks
    return track.type !== 'video';
  });

  return (
    <div className="w-80 h-full bg-gray-900 border-l border-white/10 p-4 overflow-y-auto">
      <h3 className="text-white font-semibold mb-4">Tracks</h3>

      {visibleTracks.length === 0 ? (
        <div className="text-gray-500 text-sm text-center py-8">
          No tracks yet. Upload media files to get started.
        </div>
      ) : (
        <div className="space-y-3">
          {visibleTracks.map((track) => (
            <div
              key={track.id}
              className="group p-3 bg-gray-800/50 border border-white/5 rounded-lg hover:bg-gray-800 hover:border-white/10 transition-all"
            >
              {/* Track Header */}
              <div className="flex items-start gap-3">
                {/* Track Icon */}
                <div className="flex-shrink-0 w-10 h-10 flex items-center justify-center bg-white/5 rounded-lg">
                  {track.type === 'video' ? (
                    <FileVideo className="w-5 h-5 text-purple-400" />
                  ) : (
                    <FileAudio className="w-5 h-5 text-blue-400" />
                  )}
                </div>

                {/* Track Info */}
                <div className="flex-1 min-w-0">
                  <div className="text-white text-sm font-medium mb-1 truncate">
                    {track.name || 'Unnamed Track'}
                  </div>
                  <div className="flex items-center gap-2 text-gray-400 text-xs">
                    <span className="capitalize">{track.type}</span>
                    {track.duration > 0 && (
                      <>
                        <span>•</span>
                        <span>{formatDuration(track.duration)}</span>
                      </>
                    )}
                    <span>•</span>
                    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium ${
                      track.status === 'ready'
                        ? 'bg-green-500/20 text-green-400'
                        : track.status === 'processing'
                        ? 'bg-blue-500/20 text-blue-400'
                        : 'bg-red-500/20 text-red-400'
                    }`}>
                      {track.status}
                    </span>
                  </div>
                </div>

                {/* Download Button or Processing Loader */}
                {track.status === 'processing' ? (
                  <div className="flex-shrink-0 w-8 h-8 flex items-center justify-center">
                    <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
                  </div>
                ) : track.status === 'ready' ? (
                  <button
                    onClick={(e) => handleDownload(track, e)}
                    className="flex-shrink-0 w-8 h-8 flex items-center justify-center bg-white/5 hover:bg-white/10 rounded-lg transition-all opacity-0 group-hover:opacity-100"
                    title="Download track"
                  >
                    <Download className="w-4 h-4 text-gray-400" />
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Snackbar Notification */}
      {showSnackbar && (
        <div className="fixed bottom-6 right-6 bg-gray-800 border border-white/10 rounded-lg shadow-2xl px-4 py-3 text-white text-sm max-w-md z-50 animate-in slide-in-from-bottom-5">
          <div className="flex items-center gap-3">
            <div className="flex-shrink-0 w-8 h-8 flex items-center justify-center bg-green-500/20 rounded-full">
              <FileAudio className="w-4 h-4 text-green-400" />
            </div>
            <div className="flex-1">
              {snackbarMessage}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
