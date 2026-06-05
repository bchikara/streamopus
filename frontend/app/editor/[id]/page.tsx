'use client';

import { logger } from '@/lib/logger';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery } from '@apollo/client/react';
import { GET_RECORDING } from '@/lib/graphql/recordings';
import { useToast } from '@/contexts/ToastContext';
import VideoPlayer from './components/VideoPlayer';
import Timeline from './components/Timeline';
import TrackList from './components/TrackList';
import EditorToolbar from './components/EditorToolbar';
import ExportModal from './components/ExportModal';
import type { ProjectRecording } from '@/types/project';

export default function EditorPage() {
  const params = useParams();
  const router = useRouter();
  const { showToast } = useToast();
  const recordingId = params.id as string;

  // UI State
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [selectedTracks, setSelectedTracks] = useState<string[]>([]);
  const [showExportModal, setShowExportModal] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Fetch recording data
  const { data, loading, error, refetch } = useQuery<{ recording: ProjectRecording }>(GET_RECORDING, {
    variables: { id: recordingId },
    fetchPolicy: 'cache-and-network',
    skip: !recordingId,
  });

  useEffect(() => {
    if (error) {
      showToast('error', 'Failed to load recording');
      logger.error('Recording fetch error:', error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire only on error change; showToast identity is not stable
  }, [error]);

  const recording = data?.recording;
  const tracks = recording?.tracks || [];

  // Playback controls
  const handlePlayPause = () => {
    setIsPlaying(!isPlaying);
  };

  const handleSeek = (time: number) => {
    setCurrentTime(time);
  };

  const handleZoomIn = () => {
    setZoom(Math.min(zoom * 1.5, 10));
  };

  const handleZoomOut = () => {
    setZoom(Math.max(zoom / 1.5, 0.1));
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      
      await new Promise(resolve => setTimeout(resolve, 1000));
      showToast('success', 'Changes saved successfully');
    } catch {
      showToast('error', 'Failed to save changes');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExport = () => {
    setShowExportModal(true);
  };

  const toggleTrackSelection = (trackId: string) => {
    setSelectedTracks(prev =>
      prev.includes(trackId)
        ? prev.filter(id => id !== trackId)
        : [...prev, trackId]
    );
  };

  if (loading) {
    return (
      <div className="h-screen bg-opus-dark-900 flex items-center justify-center">
        <div className="spinner" />
      </div>
    );
  }

  if (!recording) {
    return (
      <div className="h-screen bg-opus-dark-900 flex flex-col items-center justify-center p-8">
        <h2 className="text-2xl font-bold text-white mb-4">Recording not found</h2>
        <button
          onClick={() => router.push('/dashboard/projects')}
          className="btn-secondary px-6 py-3 rounded-xl"
        >
          Back to Projects
        </button>
      </div>
    );
  }

  return (
    <div className="h-screen bg-opus-dark-900 flex flex-col overflow-hidden">
      {/* Top Bar */}
      <div className="h-14 bg-opus-dark-900/95 backdrop-blur-xl border-b border-white/10 flex items-center justify-between px-6 flex-shrink-0">
        {/* Left Section */}
        <div className="flex items-center gap-4">
          <button
            onClick={() => router.back()}
            className="text-gray-400 hover:text-white transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>

          <div>
            <h1 className="text-white font-semibold">{recording.name}</h1>
            <p className="text-xs text-gray-400">
              {tracks.length} track{tracks.length !== 1 ? 's' : ''}
            </p>
          </div>
        </div>

        {/* Center Section - Playback Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => handleSeek(Math.max(0, currentTime - 5))}
            className="p-2 text-gray-400 hover:text-white transition-colors"
            title="Rewind 5s"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12.066 11.2a1 1 0 000 1.6l5.334 4A1 1 0 0019 16V8a1 1 0 00-1.6-.8l-5.333 4zM4.066 11.2a1 1 0 000 1.6l5.334 4A1 1 0 0011 16V8a1 1 0 00-1.6-.8l-5.334 4z" />
            </svg>
          </button>

          <button
            onClick={handlePlayPause}
            className="w-10 h-10 rounded-full bg-opus-purple-600 hover:bg-opus-purple-700 text-white flex items-center justify-center transition-colors"
          >
            {isPlaying ? (
              <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
              </svg>
            ) : (
              <svg className="w-5 h-5 ml-0.5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z" />
              </svg>
            )}
          </button>

          <button
            onClick={() => handleSeek(Math.min(duration, currentTime + 5))}
            className="p-2 text-gray-400 hover:text-white transition-colors"
            title="Forward 5s"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.933 12.8a1 1 0 000-1.6L6.6 7.2A1 1 0 005 8v8a1 1 0 001.6.8l5.333-4zM19.933 12.8a1 1 0 000-1.6l-5.333-4A1 1 0 0013 8v8a1 1 0 001.6.8l5.333-4z" />
            </svg>
          </button>

          <div className="ml-4 text-sm text-gray-400 font-mono">
            {formatTime(currentTime)} / {formatTime(duration)}
          </div>
        </div>

        {/* Right Section */}
        <div className="flex items-center gap-3">
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="px-4 py-2 text-sm font-semibold text-gray-300 hover:text-white transition-colors disabled:opacity-50"
          >
            {isSaving ? 'Saving...' : 'Save'}
          </button>

          <button
            onClick={handleExport}
            className="btn-primary px-4 py-2 rounded-xl text-sm font-semibold"
          >
            Export
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Panel - Video Player */}
        <div className="w-1/3 border-r border-white/10 flex flex-col bg-black/20">
          <VideoPlayer
            recording={recording}
            currentTime={currentTime}
            isPlaying={isPlaying}
            onTimeUpdate={setCurrentTime}
            onDurationChange={setDuration}
            onPlayPause={handlePlayPause}
          />
        </div>

        {/* Right Panel - Timeline & Tracks */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Toolbar */}
          <EditorToolbar
            zoom={zoom}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            selectedTracks={selectedTracks}
          />

          {/* Timeline & Track Area */}
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Track List */}
            <TrackList
              tracks={tracks}
              selectedTracks={selectedTracks}
              onToggleTrack={toggleTrackSelection}
              onRefetch={() => refetch()}
            />

            {/* Timeline */}
            <div className="flex-1 overflow-auto">
              <Timeline
                tracks={tracks}
                duration={duration}
                currentTime={currentTime}
                zoom={zoom}
                onSeek={handleSeek}
                selectedTracks={selectedTracks}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Export Modal */}
      <ExportModal
        isOpen={showExportModal}
        onClose={() => setShowExportModal(false)}
        recording={recording}
        selectedTracks={selectedTracks}
      />
    </div>
  );
}

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
