'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Lottie from 'lottie-react';
import { X, UploadCloud, Video, Music, FileUp } from 'lucide-react';
import { useToast } from '@/contexts/ToastContext';
import { ChunkUploader, type UploadProgress } from '@/lib/upload/ChunkUploader';


/**
 * Animated lime progress ring for the upload state. A soft track circle with a
 * lime arc that fills to `progress`, the live % in the centre, a pulsing glow,
 * and a rotating shimmer arc on top for life. When `indeterminate` (small
 * direct uploads report no granular %), the whole ring spins instead.
 */
function UploadProgressRing({ progress, indeterminate, fileName }: { progress: number; indeterminate?: boolean; fileName?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(progress)));
  // Lottie upload animation (lime cloud + arrow flowing up), loaded from
  // /public. Falls back gracefully if it can't load. Loops while uploading.
  const [anim, setAnim] = useState<object | null>(null);
  useEffect(() => {
    let alive = true;
    fetch('/lottie/upload.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setAnim(d); })
      .catch(() => { /* fall back to the glow + label below */ });
    return () => { alive = false; };
  }, []);

  return (
    <div className="mb-6 flex flex-col items-center justify-center py-6">
      <div className="relative h-32 w-32">
        {/* soft pulsing glow behind the animation */}
        <motion.div
          className="absolute inset-3 rounded-full bg-cue-lime/15 blur-xl"
          animate={{ opacity: [0.3, 0.65, 0.3], scale: [0.9, 1.05, 0.9] }}
          transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
        />
        {anim ? (
          <Lottie animationData={anim} loop className="relative h-full w-full" />
        ) : (
          // Fallback if the Lottie asset fails: a gentle pulsing cloud icon.
          <motion.div
            className="relative flex h-full w-full items-center justify-center text-cue-lime"
            animate={{ y: [2, -2, 2] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
          >
            <UploadCloud className="h-12 w-12" strokeWidth={1.5} />
          </motion.div>
        )}
      </div>
      {/* live % (or 'Uploading' when the source reports no granular progress) +
          a thin determinate progress bar so the number has visible motion. */}
      <div className="mt-2 flex flex-col items-center">
        {indeterminate ? (
          <motion.span
            className="font-display text-lg font-medium text-cue-text"
            animate={{ opacity: [0.5, 1, 0.5] }}
            transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
          >
            Uploading…
          </motion.span>
        ) : (
          <span className="font-display text-2xl font-medium tracking-tight text-cue-text tabular-nums">
            {pct}<span className="text-base text-cue-muted">%</span>
          </span>
        )}
        {!indeterminate && (
          <div className="mt-3 h-1.5 w-44 overflow-hidden rounded-full bg-white/10">
            <motion.div
              className="h-full rounded-full bg-cue-lime"
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ type: 'spring', stiffness: 90, damping: 20 }}
            />
          </div>
        )}
      </div>
      {fileName && (
        <p className="mt-4 max-w-xs truncate text-center text-sm text-cue-muted">{fileName}</p>
      )}
    </div>
  );
}


interface UploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Existing studio to attach the upload to. Omit on the new-studio flow and
   *  pass `ensureProjectId` instead, so the studio is created only on submit. */
  projectId?: string;
  /** Lazily resolve/create the studio id at submit time (create-on-submit:
   *  cancelling the modal never leaves an orphaned empty studio). */
  ensureProjectId?: () => Promise<string>;
  /** Called after a successful upload with the studio id. When provided, the
   *  modal lets the parent decide what happens next (e.g. navigate to the new
   *  studio) instead of doing a full window.reload() in place. */
  onUploaded?: (projectId: string) => void;
}

// Direct upload threshold - files larger than this use multipart upload
const DIRECT_UPLOAD_THRESHOLD = 10 * 1024 * 1024; // 10MB

// Subset of the persisted upload state that the resume dialog reads
interface ResumeState {
  fileName: string;
  fileSize: number;
  uploadedBytes: number;
}

export default function UploadModal({ isOpen, onClose, projectId, ensureProjectId, onUploaded }: UploadModalProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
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

    // Resolve the studio to attach to — only NOW (on real submit) is a studio
    // created in the new-studio flow, so cancelling never orphans an empty one.
    let targetProjectId = projectId;
    if (!targetProjectId && ensureProjectId) {
      try {
        targetProjectId = await ensureProjectId();
      } catch (error) {
        logger.error('Failed to create studio for upload:', error);
        showToast('error', 'Could not create studio for this upload');
        return;
      }
    }
    if (!targetProjectId) {
      showToast('error', 'No studio to upload to');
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
          projectId: targetProjectId,
          onProgress: (progress: UploadProgress) => {
            setUploadProgress(progress.progress);
          },
          onComplete: () => {
            showToast('success', 'File uploaded successfully');
            setIsChunkedUpload(false);
            handleClose();
            if (onUploaded) onUploaded(targetProjectId);
            else window.location.reload();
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
      formData.append('projectId', targetProjectId);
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
      if (onUploaded) onUploaded(targetProjectId);
      else window.location.reload();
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

              {/* File Drop Zone — hidden during upload (ring takes over) */}
              {isUploading ? null : !selectedFile ? (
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

              {/* Upload progress — animated lime conic ring with the live %
                  in the centre. Chunked uploads report a real %; small direct
                  uploads have no granular progress, so we show an indeterminate
                  spin (indeterminate = chunked flag off while uploading). */}
              {isUploading && (
                <UploadProgressRing
                  progress={uploadProgress}
                  indeterminate={!isChunkedUpload}
                  fileName={selectedFile?.name}
                />
              )}

              {/* Actions — during upload the Lottie carries the state, so we show
                  only a quiet "Cancel upload" (no competing spinner button). */}
              <div className="flex items-center justify-center gap-3 pt-6 border-t border-white/10">
                {isUploading ? (
                  <button
                    onClick={handleClose}
                    className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-cue-muted transition-colors hover:bg-white/5 hover:text-cue-text"
                  >
                    Cancel upload
                  </button>
                ) : (
                  <div className="flex w-full items-center justify-end gap-3">
                    <button
                      onClick={handleClose}
                      className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-cue-text hover:bg-white/5"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleUpload}
                      disabled={!selectedFile}
                      className="flex items-center gap-2 rounded-full bg-cue-lime px-5 py-2.5 text-sm font-medium text-cue-bg hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <UploadCloud className="w-5 h-5" />
                      <span className="font-medium">Upload</span>
                    </button>
                  </div>
                )}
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
