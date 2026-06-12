'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, UploadCloud, Video, Music, FileUp } from 'lucide-react';
import { useToast } from '@/contexts/ToastContext';
import { ChunkUploader, type UploadProgress } from '@/lib/upload/ChunkUploader';


interface UploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
}

// Direct upload threshold - files larger than this use multipart upload
const DIRECT_UPLOAD_THRESHOLD = 10 * 1024 * 1024; // 10MB

// Subset of the persisted upload state that the resume dialog reads
interface ResumeState {
  fileName: string;
  fileSize: number;
  uploadedBytes: number;
}

export default function UploadModal({ isOpen, onClose, projectId }: UploadModalProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [speakerCount, setSpeakerCount] = useState(1);
  const [speakerName, setSpeakerName] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isChunkedUpload, setIsChunkedUpload] = useState(false);
  const [showResumeDialog, setShowResumeDialog] = useState(false);
  const [resumeState, setResumeState] = useState<ResumeState | null>(null);
  const [resumeCallbacks, setResumeCallbacks] = useState<{ resume: () => void; startFresh: () => void } | null>(null);
  const chunkUploaderRef = useRef<ChunkUploader | null>(null);

  const [isDirectUploading, setIsDirectUploading] = useState(false);

  const isUploading = isDirectUploading || isChunkedUpload;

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

      try {
        setIsChunkedUpload(true);
        setUploadProgress(0);

        // Use ChunkUploader for large files (multipart upload to R2)
        const uploader = new ChunkUploader({
          file: selectedFile,
          projectId,
          onProgress: (progress: UploadProgress) => {
            setUploadProgress(progress.progress);
          },
          onComplete: () => {
            showToast('success', 'File uploaded successfully');
            setIsChunkedUpload(false);
            handleClose();
            window.location.reload();
          },
          onError: (error) => {
            logger.error('Chunked upload error:', error);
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
      } catch (error: unknown) {
        logger.error('Chunked upload error:', error);
        const message = error instanceof Error ? error.message : 'Failed to upload file';
        showToast('error', message);
        setIsChunkedUpload(false);
      }
      return;
    }

    // Small files: direct REST upload (< 10MB)
    try {
      setIsDirectUploading(true);

      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('projectId', projectId);
      formData.append('name', selectedFile.name);

      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      const response = await fetch(`${API_BASE_URL}/api/upload`, {
        method: 'POST',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({ message: 'Upload failed' }));
        throw new Error(err.message || 'Upload failed');
      }

      showToast('success', 'File uploaded successfully');
      handleClose();
      window.location.reload();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to upload file';
      showToast('error', message);
    } finally {
      setIsDirectUploading(false);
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
              className="bg-cue-overlay border border-white/10 rounded-cue-xl shadow-cue-panel p-8 max-w-2xl w-full max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="font-display text-3xl font-medium tracking-tight text-cue-text mb-1">Upload File</h2>
                  <p className="text-cue-muted">Add audio or video to your project</p>
                </div>
                <button
                  onClick={handleClose}
                  className="rounded-md p-2 text-cue-muted transition-colors hover:bg-white/5 hover:text-cue-text"
                  disabled={isUploading}
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              {/* File Drop Zone */}
              {!selectedFile ? (
                <div
                  onDrop={handleDrop}
                  onDragOver={handleDragOver}
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-white/15 rounded-cue-lg p-12 text-center cursor-pointer hover:border-cue-lime/50 hover:bg-white/5 transition-all mb-6"
                >
                  <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-cue-lime/10 flex items-center justify-center">
                    <UploadCloud className="w-10 h-10 text-cue-lime" />
                  </div>
                  <p className="text-cue-text font-medium text-lg mb-2">Drop your file here</p>
                  <p className="text-cue-muted mb-4">or click to browse</p>
                  <p className="text-sm text-cue-faint">Supports MP4, MOV, MKV, MP3, WAV (Max 2GB)</p>
                </div>
              ) : (
                // Selected File Preview
                <div className="bg-cue-surface border border-white/[0.08] rounded-cue-lg p-6 mb-6">
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-cue bg-cue-lime/10 flex items-center justify-center flex-shrink-0">
                      {selectedFile.type.startsWith('video') ? (
                        <Video className="w-6 h-6 text-cue-lime" />
                      ) : (
                        <Music className="w-6 h-6 text-cue-lime" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-cue-text font-medium truncate">{selectedFile.name}</h3>
                      <p className="text-sm text-cue-muted">{formatFileSize(selectedFile.size)}</p>
                    </div>
                    <button
                      onClick={() => setSelectedFile(null)}
                      className="rounded-md p-2 text-cue-muted transition-colors hover:bg-white/5 hover:text-cue-text flex-shrink-0"
                      disabled={isUploading}
                    >
                      <X className="w-5 h-5" />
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
                    <span className="text-sm text-cue-muted">Uploading…</span>
                    <span className="text-sm font-medium text-cue-lime">{Math.round(uploadProgress)}%</span>
                  </div>
                  <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
                    <motion.div
                      className="h-full bg-cue-lime"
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
                    <label className="block text-cue-text font-medium mb-3">
                      How many speakers are in this recording?
                    </label>
                    <div className="flex items-center gap-4">
                      <button
                        onClick={() => setSpeakerCount(Math.max(1, speakerCount - 1))}
                        className="w-12 h-12 rounded-cue bg-white/5 border border-white/10 hover:bg-white/10 transition-all flex items-center justify-center text-cue-text font-medium text-xl disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={speakerCount <= 1 || isUploading}
                      >
                        −
                      </button>
                      <div className="flex-1 text-center">
                        <div className="font-display text-4xl font-medium text-cue-text">{speakerCount}</div>
                        <div className="text-sm text-cue-muted">Speaker{speakerCount !== 1 ? 's' : ''}</div>
                      </div>
                      <button
                        onClick={() => setSpeakerCount(Math.min(10, speakerCount + 1))}
                        className="w-12 h-12 rounded-cue bg-white/5 border border-white/10 hover:bg-white/10 transition-all flex items-center justify-center text-cue-text font-medium text-xl disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={speakerCount >= 10 || isUploading}
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {/* Speaker Name (Optional) */}
                  <div>
                    <label className="block text-cue-text font-medium mb-3">
                      Speaker name (optional)
                    </label>
                    <input
                      type="text"
                      value={speakerName}
                      onChange={(e) => setSpeakerName(e.target.value)}
                      placeholder="Enter speaker name"
                      className="w-full px-4 py-3 bg-white/[0.04] border border-white/10 rounded-cue text-cue-text placeholder-cue-faint focus:outline-none focus:ring-2 focus:ring-cue-lime/30 focus:border-cue-lime/55 transition-all"
                      disabled={isUploading}
                    />
                    <p className="text-sm text-cue-faint mt-2">
                      Leave blank to use default naming (Speaker 1, Speaker 2, etc.)
                    </p>
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center justify-end gap-3 pt-6 border-t border-white/10">
                <button
                  onClick={handleClose}
                  className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-cue-text hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={isUploading}
                >
                  Cancel
                </button>
                <button
                  onClick={handleUpload}
                  disabled={!selectedFile || isUploading}
                  className="rounded-full bg-cue-lime px-5 py-2.5 text-sm font-medium text-cue-bg hover:brightness-105 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isUploading ? (
                    <>
                      <div className="w-5 h-5 border-2 border-cue-bg/30 border-t-cue-bg rounded-full animate-spin" />
                      <span className="font-medium">Uploading...</span>
                    </>
                  ) : (
                    <>
                      <UploadCloud className="w-5 h-5" />
                      <span className="font-medium">Upload</span>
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
              className="bg-cue-overlay border border-white/10 rounded-cue-xl shadow-cue-panel p-6 max-w-md w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-4 mb-6">
                <div className="w-12 h-12 rounded-cue bg-cue-lime/10 flex items-center justify-center flex-shrink-0">
                  <FileUp className="w-6 h-6 text-cue-lime" />
                </div>
                <div className="flex-1">
                  <h3 className="font-display text-xl font-medium tracking-tight text-cue-text mb-2">Resume Upload?</h3>
                  <p className="text-cue-muted text-sm leading-relaxed">
                    Found incomplete upload for <span className="text-cue-text font-medium">{resumeState.fileName}</span>
                  </p>
                  <div className="mt-3 space-y-1">
                    <p className="text-sm text-cue-faint">
                      Progress: <span className="text-cue-lime font-medium">
                        {Math.round((resumeState.uploadedBytes / resumeState.fileSize) * 100)}%
                      </span>
                    </p>
                    <p className="text-sm text-cue-faint">
                      Size: <span className="text-cue-text">{formatFileSize(resumeState.fileSize)}</span>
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
                  className="flex-1 rounded-full border border-white/15 px-4 py-3 text-sm font-medium text-cue-text hover:bg-white/5 transition-all"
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
                  className="flex-1 rounded-full bg-cue-lime px-4 py-3 text-sm font-medium text-cue-bg hover:brightness-105 transition-all"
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
