'use client';

import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useToast } from '@/contexts/ToastContext';
import { useMutation } from '@apollo/client/react';
import { UPLOAD_AUDIO_FILE, UPLOAD_VIDEO_FILE } from '@/lib/graphql/uploads';

interface UploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
}

export default function UploadModal({ isOpen, onClose, projectId }: UploadModalProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [speakerCount, setSpeakerCount] = useState(1);
  const [speakerName, setSpeakerName] = useState('');

  const [uploadAudioFile, { loading: uploadingAudio }] = useMutation(UPLOAD_AUDIO_FILE);
  const [uploadVideoFile, { loading: uploadingVideo }] = useMutation(UPLOAD_VIDEO_FILE);

  const isUploading = uploadingAudio || uploadingVideo;

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      // Validate file type
      const validTypes = ['video/mp4', 'video/quicktime', 'video/x-matroska', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4'];
      if (!validTypes.includes(file.type)) {
        showToast('error', 'Please select a valid video or audio file');
        return;
      }

      // Validate file size (max 2GB)
      const maxSize = 2 * 1024 * 1024 * 1024; // 2GB
      if (file.size > maxSize) {
        showToast('error', 'File size must be less than 2GB');
        return;
      }

      setSelectedFile(file);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();

    const file = e.dataTransfer.files[0];
    if (file) {
      const validTypes = ['video/mp4', 'video/quicktime', 'video/x-matroska', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4'];
      if (!validTypes.includes(file.type)) {
        showToast('error', 'Please select a valid video or audio file');
        return;
      }

      const maxSize = 2 * 1024 * 1024 * 1024;
      if (file.size > maxSize) {
        showToast('error', 'File size must be less than 2GB');
        return;
      }

      setSelectedFile(file);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      showToast('error', 'Please select a file');
      return;
    }

    if (speakerCount < 1) {
      showToast('error', 'Speaker count must be at least 1');
      return;
    }

    try {
      const isVideo = selectedFile.type.startsWith('video');

      // Use appropriate GraphQL mutation based on file type
      if (isVideo) {
        await uploadVideoFile({
          variables: {
            file: selectedFile,
            projectId,
            name: selectedFile.name,
          },
        });
      } else {
        await uploadAudioFile({
          variables: {
            file: selectedFile,
            projectId,
            name: selectedFile.name,
          },
        });
      }

      showToast('success', 'File uploaded successfully');
      handleClose();

      // Trigger refetch of project data
      window.location.reload();
    } catch (error: any) {
      console.error('Upload error:', error);
      showToast('error', error.message || 'Failed to upload file');
    }
  };

  const handleClose = () => {
    setSelectedFile(null);
    setSpeakerCount(1);
    setSpeakerName('');
    onClose();
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleClose}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50"
          />

          {/* Modal */}
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ type: 'spring', duration: 0.5 }}
              className="glass-card rounded-3xl border border-white/20 p-8 max-w-2xl w-full max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-3xl font-bold text-white mb-1">Upload File</h2>
                  <p className="text-gray-400">Add audio or video to your project</p>
                </div>
                <button
                  onClick={handleClose}
                  className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-lg transition-all"
                  disabled={isUploading}
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* File Drop Zone */}
              {!selectedFile ? (
                <div
                  onDrop={handleDrop}
                  onDragOver={handleDragOver}
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-white/20 rounded-2xl p-12 text-center cursor-pointer hover:border-opus-purple-500/50 hover:bg-white/5 transition-all mb-6"
                >
                  <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 flex items-center justify-center">
                    <svg className="w-10 h-10 text-opus-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                    </svg>
                  </div>
                  <p className="text-white font-semibold text-lg mb-2">Drop your file here</p>
                  <p className="text-gray-400 mb-4">or click to browse</p>
                  <p className="text-sm text-gray-500">Supports MP4, MOV, MKV, MP3, WAV (Max 2GB)</p>
                </div>
              ) : (
                // Selected File Preview
                <div className="glass-dark rounded-2xl p-6 mb-6">
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 flex items-center justify-center flex-shrink-0">
                      {selectedFile.type.startsWith('video') ? (
                        <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                      ) : (
                        <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                        </svg>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-white font-semibold truncate">{selectedFile.name}</h3>
                      <p className="text-sm text-gray-400">{formatFileSize(selectedFile.size)}</p>
                    </div>
                    <button
                      onClick={() => setSelectedFile(null)}
                      className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-lg transition-all flex-shrink-0"
                      disabled={isUploading}
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="video/*,audio/*"
                onChange={handleFileSelect}
                className="hidden"
              />

              {/* Speaker Configuration */}
              {selectedFile && (
                <div className="space-y-6 mb-6">
                  {/* Speaker Count */}
                  <div>
                    <label className="block text-white font-semibold mb-3">
                      How many speakers are in this recording?
                    </label>
                    <div className="flex items-center gap-4">
                      <button
                        onClick={() => setSpeakerCount(Math.max(1, speakerCount - 1))}
                        className="w-12 h-12 rounded-xl bg-white/5 border border-white/10 hover:bg-white/10 transition-all flex items-center justify-center text-white font-bold text-xl"
                        disabled={speakerCount <= 1 || isUploading}
                      >
                        −
                      </button>
                      <div className="flex-1 text-center">
                        <div className="text-4xl font-bold text-white">{speakerCount}</div>
                        <div className="text-sm text-gray-400">Speaker{speakerCount !== 1 ? 's' : ''}</div>
                      </div>
                      <button
                        onClick={() => setSpeakerCount(Math.min(10, speakerCount + 1))}
                        className="w-12 h-12 rounded-xl bg-white/5 border border-white/10 hover:bg-white/10 transition-all flex items-center justify-center text-white font-bold text-xl"
                        disabled={speakerCount >= 10 || isUploading}
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {/* Speaker Name (Optional) */}
                  <div>
                    <label className="block text-white font-semibold mb-3">
                      Speaker name (optional)
                    </label>
                    <input
                      type="text"
                      value={speakerName}
                      onChange={(e) => setSpeakerName(e.target.value)}
                      placeholder="Enter speaker name"
                      className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-opus-purple-500/50 focus:border-opus-purple-500/50 transition-all"
                      disabled={isUploading}
                    />
                    <p className="text-sm text-gray-500 mt-2">
                      Leave blank to use default naming (Speaker 1, Speaker 2, etc.)
                    </p>
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center justify-end gap-4 pt-6 border-t border-white/10">
                <button
                  onClick={handleClose}
                  className="btn-secondary px-6 py-3 rounded-xl"
                  disabled={isUploading}
                >
                  Cancel
                </button>
                <button
                  onClick={handleUpload}
                  disabled={!selectedFile || isUploading}
                  className="btn-primary px-8 py-3 rounded-xl flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isUploading ? (
                    <>
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span className="font-semibold">Uploading...</span>
                    </>
                  ) : (
                    <>
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                      </svg>
                      <span className="font-semibold">Upload</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
