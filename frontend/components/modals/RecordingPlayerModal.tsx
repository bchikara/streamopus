'use client';

import React from 'react';
import { X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import MediaPlayer from '../player/MediaPlayer';

interface Recording {
  id: string;
  name: string;
  fileUrl: string;
  fileType: string;
  duration: number;
  thumbnail?: string;
  createdAt: string;
}

interface RecordingPlayerModalProps {
  isOpen: boolean;
  onClose: () => void;
  recording: Recording | null;
}

export default function RecordingPlayerModal({
  isOpen,
  onClose,
  recording,
}: RecordingPlayerModalProps) {
  if (!recording) return null;

  // Get track ID from first track
  const trackId = recording.tracks?.[0]?.id || '';

  // Determine media type from fileType or track type
  const fileType = recording.fileType || recording.tracks?.[0]?.type || 'audio/mpeg';
  // Handle both MIME types (video/mp4) and simple types (video, audio)
  const isVideo = fileType.startsWith('video/') || fileType === 'video';
  const isAudio = fileType.startsWith('audio/') || fileType === 'audio';
  const mediaType = isVideo ? 'video' : 'audio';

  // Debug logging
  console.log('🎬 RecordingPlayerModal rendering with:', {
    name: recording.name,
    trackId,
    fileType,
    mediaType,
    duration: recording.duration,
    tracks: recording.tracks
  });

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50"
          />

          {/* Modal */}
          <div className="fixed inset-0 flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="w-full max-w-5xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="bg-gray-900/95 backdrop-blur-xl border border-white/10 rounded-t-2xl px-6 py-4 flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-semibold text-white">
                    {recording.name}
                  </h2>
                  <p className="text-sm text-gray-400 mt-1">
                    Created {new Date(recording.createdAt).toLocaleDateString()}
                  </p>
                </div>

                <button
                  onClick={onClose}
                  className="w-10 h-10 flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 transition-colors"
                >
                  <X className="w-5 h-5 text-white" />
                </button>
              </div>

              {/* Player */}
              <div className="bg-black rounded-b-2xl overflow-hidden">
                {trackId ? (
                  <MediaPlayer
                    trackId={trackId}
                    type={mediaType}
                    title={recording.name}
                    poster={recording.thumbnail}
                  />
                ) : (
                  <div className="aspect-video bg-gray-900 flex items-center justify-center">
                    <div className="text-center text-gray-400">
                      <p className="mb-2">No audio file available</p>
                      <p className="text-sm">This recording doesn't have a playable file.</p>
                    </div>
                  </div>
                )}
              </div>

              {/* Info Panel */}
              <div className="bg-gray-900/95 backdrop-blur-xl border border-white/10 border-t-0 rounded-b-2xl px-6 py-4 mt-0">
                <div className="flex items-center justify-between text-sm">
                  <div className="flex items-center gap-6">
                    <div>
                      <span className="text-gray-400">Type:</span>
                      <span className="text-white ml-2 font-medium">
                        {isVideo ? 'Video' : 'Audio'}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-400">Duration:</span>
                      <span className="text-white ml-2 font-medium">
                        {Math.floor(recording.duration / 60)}:
                        {String(Math.floor(recording.duration % 60)).padStart(2, '0')}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-400">Format:</span>
                      <span className="text-white ml-2 font-medium">
                        {fileType.split('/')[1]?.toUpperCase() || 'Unknown'}
                      </span>
                    </div>
                  </div>

                  <div className="text-gray-400 text-xs">
                    Press <kbd className="px-2 py-1 bg-white/10 rounded">Space</kbd> to play/pause,{' '}
                    <kbd className="px-2 py-1 bg-white/10 rounded">F</kbd> for fullscreen
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
