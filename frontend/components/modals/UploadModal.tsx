'use client';

import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useToast } from '@/contexts/ToastContext';
import { useMutation } from '@apollo/client/react';
import { UPLOAD_AUDIO_FILE, UPLOAD_VIDEO_FILE } from '@/lib/graphql/uploads';
import { ChunkUploader, type UploadProgress } from '@/lib/upload/ChunkUploader';

interface UploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
}

// Direct upload threshold - files larger than this use multipart upload
const DIRECT_UPLOAD_THRESHOLD = 10 * 1024 * 1024; // 10MB

export default function UploadModal({ isOpen, onClose, projectId }: UploadModalProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [speakerCount, setSpeakerCount] = useState(1);
  const [speakerName, setSpeakerName] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isChunkedUpload, setIsChunkedUpload] = useState(false);
  const [showResumeDialog, setShowResumeDialog] = useState(false);
  const [resumeState, setResumeState] = useState<any>(null);
  const [resumeCallbacks, setResumeCallbacks] = useState<{ resume: () => void; startFresh: () => void } | null>(null);
  const chunkUploaderRef = useRef<ChunkUploader | null>(null);

  const [uploadAudioFile, { loading: uploadingAudio }] = useMutation(UPLOAD_AUDIO_FILE);
  const [uploadVideoFile, { loading: uploadingVideo }] = useMutation(UPLOAD_VIDEO_FILE);

  const isUploading = uploadingAudio || uploadingVideo || isChunkedUpload;

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      // Validate file type
      const validTypes = ['video/mp4', 'video/quicktime', 'video/x-matroska', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4'];
      if (!validTypes.includes(file.type)) {
        showToast('error', 'Please select a valid video or audio file');
        return;
      }

      // Validate file size (max 5GB - multipart upload handles large files)
      const maxSize = 5 * 1024 * 1024 * 1024; // 5GB
      if (file.size > maxSize) {
        showToast('error', 'File size must be less than 5GB');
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

      const maxSize = 5 * 1024 * 1024 * 1024; // 5GB
      if (file.size > maxSize) {
        showToast('error', 'File size must be less than 5GB');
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

    // Check if file size exceeds direct upload threshold
    if (selectedFile.size > DIRECT_UPLOAD_THRESHOLD) {
      console.log(`File size (${(selectedFile.size / 1024 / 1024).toFixed(2)}MB) exceeds 10MB threshold. Using chunked multipart upload to R2.`);

      try {
        setIsChunkedUpload(true);
        setUploadProgress(0);

        // Use ChunkUploader for large files (multipart upload to R2)
        const uploader = new ChunkUploader({
          file: selectedFile,
          projectId,
          onProgress: (progress: UploadProgress) => {
            setUploadProgress(progress.progress);
            console.log(`Upload progress: ${progress.progress}%`);
          },
          onComplete: (result) => {
            console.log('Upload complete:', result);
            showToast('success', 'File uploaded successfully to R2');
            setIsChunkedUpload(false);
            handleClose();
            window.location.reload();
          },
          onError: (error) => {
            console.error('Chunked upload error:', error);
            showToast('error', error.message || 'Failed to upload file');
            setIsChunkedUpload(false);
          },
          onResumePrompt: (savedState, resume, startFresh) => {
            // Show resume dialog to user (Google Drive style)
            setResumeState(savedState);
            setResumeCallbacks({ resume, startFresh });
            setShowResumeDialog(true);
          },
        });

        chunkUploaderRef.current = uploader;
        await uploader.start();
      } catch (error: any) {
        console.error('Chunked upload error:', error);
        showToast('error', error.message || 'Failed to upload file');
        setIsChunkedUpload(false);
      }
      return;
    }

    // Small files: use direct GraphQL upload (< 10MB)
    try {
      const isVideo = selectedFile.type.startsWith('video');

      console.log(`File size (${(selectedFile.size / 1024 / 1024).toFixed(2)}MB) < 10MB. Using direct GraphQL upload to R2.`);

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

      showToast('success', 'File uploaded successfully to R2');
      handleClose();

      // Trigger refetch of project data
      window.location.reload();
    } catch (error: any) {
      console.error('Upload error:', error);

      // Check if error indicates file is too large
      if (error.message?.includes('exceeds 10MB') || error.graphQLErrors?.[0]?.extensions?.code === 'FILE_TOO_LARGE') {
        console.log('File too large error received, falling back to chunked upload');

        // Retry with chunked upload
        handleUpload(); // This will trigger the chunked upload path
        return;
      }

      showToast('error', error.message || 'Failed to upload file');
    }
  };

  const handleClose = () => {
    // Cancel chunked upload if in progress
    if (chunkUploaderRef.current && isChunkedUpload) {
      chunkUploaderRef.current.cancel();
      chunkUploaderRef.current = null;
    }

    setSelectedFile(null);
    setSpeakerCount(1);
    setSpeakerName('');
    setUploadProgress(0);
    setIsChunkedUpload(false);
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
    <>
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

              {/* Upload Progress Bar for Chunked Uploads */}
              {isChunkedUpload && (
                <div className="mb-6">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm text-gray-400">Uploading to R2 Cloud Storage</span>
                    <span className="text-sm font-semibold text-opus-purple-400">{uploadProgress}%</span>
                  </div>
                  <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
                    <motion.div
                      className="h-full bg-gradient-to-r from-opus-purple-500 to-opus-gold-500"
                      initial={{ width: 0 }}
                      animate={{ width: `${uploadProgress}%` }}
                      transition={{ duration: 0.3 }}
                    />
                  </div>
                </div>
              )}

              {/* Speaker Configuration */}
              {selectedFile && !isChunkedUpload && (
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
                      <span className="font-semibold">
                        {isChunkedUpload ? `Uploading... ${uploadProgress}%` : 'Uploading...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                      </svg>
                      <span className="font-semibold">Upload to R2</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>

    {/* Resume Upload Dialog (Google Drive style) */}
    <AnimatePresence>
      {showResumeDialog && resumeState && resumeCallbacks && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[60]"
          />

          {/* Dialog */}
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ type: 'spring', duration: 0.3 }}
              className="glass-card rounded-2xl border border-white/20 p-6 max-w-md w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-4 mb-6">
                <div className="w-12 h-12 rounded-xl bg-opus-purple-500/20 flex items-center justify-center flex-shrink-0">
                  <svg className="w-6 h-6 text-opus-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                </div>
                <div className="flex-1">
                  <h3 className="text-xl font-bold text-white mb-2">Resume Upload?</h3>
                  <p className="text-gray-400 text-sm leading-relaxed">
                    Found incomplete upload for <span className="text-white font-medium">{resumeState.fileName}</span>
                  </p>
                  <div className="mt-3 space-y-1">
                    <p className="text-sm text-gray-500">
                      Progress: <span className="text-opus-purple-400 font-medium">
                        {Math.round((resumeState.uploadedBytes / resumeState.fileSize) * 100)}%
                      </span>
                    </p>
                    <p className="text-sm text-gray-500">
                      Size: <span className="text-white">{formatFileSize(resumeState.fileSize)}</span>
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => {
                    setShowResumeDialog(false);
                    resumeCallbacks.startFresh();
                    setResumeCallbacks(null);
                    setResumeState(null);
                  }}
                  className="flex-1 px-4 py-3 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded-xl font-medium transition-all"
                >
                  Start Fresh
                </button>
                <button
                  onClick={() => {
                    setShowResumeDialog(false);
                    resumeCallbacks.resume();
                    setResumeCallbacks(null);
                    setResumeState(null);
                  }}
                  className="flex-1 px-4 py-3 bg-gradient-to-r from-opus-purple-600 to-opus-gold-500 text-white rounded-xl font-semibold hover:shadow-lg hover:shadow-opus-purple-500/50 transition-all"
                >
                  Resume Upload
                </button>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
    </>
  );
}
