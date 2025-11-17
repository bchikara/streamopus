'use client';

import React, { useState, useRef, useCallback } from 'react';
import { X, Upload, FileWarning, Check, Pause, Play, XCircle, AlertCircle } from 'lucide-react';
import { ChunkUploader, UploadProgress } from '@/lib/upload/ChunkUploader';

interface MultipartUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  onUploadComplete?: (recordingId: string) => void;
}

const FILE_SIZE_LIMITS = {
  min: 10 * 1024 * 1024, // 10MB - minimum for multipart upload
  max: 5 * 1024 * 1024 * 1024, // 5GB - maximum file size
};

const ALLOWED_TYPES = {
  video: ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm', 'video/x-matroska', 'video/mpeg'],
  audio: ['audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/flac', 'audio/x-wav'],
  image: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
};

export default function MultipartUploadModal({
  isOpen,
  onClose,
  projectId,
  onUploadComplete,
}: MultipartUploadModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploader, setUploader] = useState<ChunkUploader | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const getFileType = (file: File): 'image' | 'audio' | 'video' | null => {
    if (ALLOWED_TYPES.video.some(type => type === file.type)) return 'video';
    if (ALLOWED_TYPES.audio.some(type => type === file.type)) return 'audio';
    if (ALLOWED_TYPES.image.some(type => type === file.type)) return 'image';
    return null;
  };

  const validateFile = (file: File): string | null => {
    const type = getFileType(file);

    if (!type) {
      return 'Invalid file type. Only video, audio, and image files are allowed.';
    }

    if (file.size < FILE_SIZE_LIMITS.min) {
      return 'File is too small for multipart upload. Use regular upload for files under 10MB.';
    }

    if (file.size > FILE_SIZE_LIMITS.max) {
      return 'File size exceeds 5GB limit.';
    }

    return null;
  };

  const handleFileSelect = (file: File) => {
    const validationError = validateFile(file);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSelectedFile(file);
    setError(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      handleFileSelect(files[0]);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      handleFileSelect(files[0]);
    }
  };

  const startUpload = () => {
    if (!selectedFile) return;

    const uploaderInstance = new ChunkUploader({
      file: selectedFile,
      projectId,
      onProgress: (uploadProgress) => {
        setProgress(uploadProgress);
      },
      onComplete: (result) => {
        console.log('[MultipartUploadModal] Upload completed:', result);
        if (onUploadComplete) {
          onUploadComplete(result.recordingId);
        }
        // Keep modal open to show completion status
        // User can manually close it
      },
      onError: (error) => {
        setError(error.message);
      },
    });

    setUploader(uploaderInstance);
    uploaderInstance.start();
  };

  const pauseUpload = () => {
    if (uploader) {
      uploader.pause();
    }
  };

  const resumeUpload = () => {
    if (uploader) {
      uploader.resume();
    }
  };

  const cancelUpload = () => {
    if (uploader) {
      uploader.cancel();
      setUploader(null);
      setProgress(null);
      setSelectedFile(null);
    }
  };

  const handleClose = () => {
    if (uploader && progress?.status === 'uploading') {
      const confirmed = window.confirm(
        'Upload is in progress. Are you sure you want to close? You can resume the upload later.'
      );
      if (!confirmed) return;
      pauseUpload();
    }
    onClose();
  };

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  };

  const formatSpeed = (bytesPerSecond: number): string => {
    return `${formatBytes(bytesPerSecond)}/s`;
  };

  const formatTime = (seconds: number): string => {
    if (seconds < 60) return `${Math.round(seconds)}s`;
    if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
    return `${Math.round(seconds / 3600)}h`;
  };

  const getStatusColor = (status: string): string => {
    switch (status) {
      case 'completed':
        return 'bg-green-500';
      case 'uploading':
        return 'bg-blue-500';
      case 'failed':
        return 'bg-red-500';
      case 'paused':
        return 'bg-yellow-500';
      default:
        return 'bg-gray-500';
    }
  };

  const getChunkStatusIcon = (status: string) => {
    switch (status) {
      case 'completed':
        return <Check className="w-4 h-4 text-green-500" />;
      case 'uploading':
        return <div className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />;
      case 'failed':
        return <XCircle className="w-4 h-4 text-red-500" />;
      default:
        return <div className="w-4 h-4 rounded-full border-2 border-gray-300" />;
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white dark:bg-gray-800 rounded-lg p-6 max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Upload Large File
          </h2>
          <button
            onClick={handleClose}
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Error Message */}
        {error && (
          <div className="mb-4 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-medium text-red-800 dark:text-red-200">Error</p>
              <p className="text-sm text-red-700 dark:text-red-300 mt-1">{error}</p>
            </div>
          </div>
        )}

        {/* File Selection (if no file selected) */}
        {!selectedFile && !progress && (
          <>
            <div
              onDrop={handleDrop}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              className={`
                border-2 border-dashed rounded-lg p-12 text-center cursor-pointer
                transition-colors duration-200
                ${
                  isDragging
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                    : 'border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500'
                }
              `}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="w-12 h-12 mx-auto mb-4 text-gray-400" />
              <p className="text-lg font-medium text-gray-700 dark:text-gray-300 mb-2">
                Drop your file here or click to browse
              </p>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Supports video, audio, and image files up to 5GB
              </p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">
                Files larger than 10MB will use multipart upload
              </p>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              accept="video/*,audio/*,image/*"
              onChange={handleFileInputChange}
            />
          </>
        )}

        {/* File Selected (ready to upload) */}
        {selectedFile && !progress && (
          <div className="space-y-4">
            <div className="p-4 bg-gray-50 dark:bg-gray-700 rounded-lg">
              <div className="flex items-start justify-between">
                <div className="flex-1">
                  <p className="font-medium text-gray-900 dark:text-white">{selectedFile.name}</p>
                  <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                    {formatBytes(selectedFile.size)} • {getFileType(selectedFile)}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedFile(null)}
                  className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex gap-3">
              <button
                onClick={startUpload}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium"
              >
                Start Upload
              </button>
              <button
                onClick={() => setSelectedFile(null)}
                className="px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Upload Progress */}
        {progress && (
          <div className="space-y-4">
            {/* Overall Progress */}
            <div className="p-4 bg-gray-50 dark:bg-gray-700 rounded-lg">
              <div className="flex items-center justify-between mb-2">
                <p className="font-medium text-gray-900 dark:text-white">{progress.fileName}</p>
                <span className="text-sm font-medium text-gray-600 dark:text-gray-400">
                  {Math.round(progress.progress)}%
                </span>
              </div>

              <div className="w-full bg-gray-200 dark:bg-gray-600 rounded-full h-2 mb-3">
                <div
                  className={`h-2 rounded-full transition-all duration-300 ${getStatusColor(progress.status)}`}
                  style={{ width: `${progress.progress}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-sm text-gray-600 dark:text-gray-400">
                <span>
                  {formatBytes(progress.uploadedSize)} / {formatBytes(progress.fileSize)}
                </span>
                <span className="flex items-center gap-2">
                  {progress.speed > 0 && (
                    <>
                      <span>{formatSpeed(progress.speed)}</span>
                      <span>•</span>
                      <span>{formatTime(progress.eta)} remaining</span>
                    </>
                  )}
                </span>
              </div>
            </div>

            {/* Status */}
            <div className="flex items-center gap-2 text-sm">
              <span className="text-gray-600 dark:text-gray-400">Status:</span>
              <span className="font-medium capitalize text-gray-900 dark:text-white">
                {progress.status}
              </span>
            </div>

            {/* Chunks List */}
            <div className="max-h-64 overflow-y-auto">
              <div className="space-y-2">
                {progress.chunks.map((chunk, index) => (
                  <div
                    key={chunk.partNumber}
                    className="flex items-center gap-3 p-2 bg-gray-50 dark:bg-gray-700 rounded"
                  >
                    {getChunkStatusIcon(chunk.status)}
                    <div className="flex-1">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Part {chunk.partNumber}
                        </span>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {formatBytes(chunk.total)}
                        </span>
                      </div>
                      {chunk.status === 'uploading' && (
                        <div className="w-full bg-gray-200 dark:bg-gray-600 rounded-full h-1 mt-1">
                          <div
                            className="bg-blue-500 h-1 rounded-full transition-all"
                            style={{ width: `${(chunk.uploaded / chunk.total) * 100}%` }}
                          />
                        </div>
                      )}
                      {chunk.error && (
                        <p className="text-xs text-red-500 mt-1">{chunk.error}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Controls */}
            <div className="flex gap-3">
              {progress.status === 'uploading' && (
                <button
                  onClick={pauseUpload}
                  className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors flex items-center justify-center gap-2"
                >
                  <Pause className="w-4 h-4" />
                  Pause
                </button>
              )}

              {progress.status === 'paused' && (
                <button
                  onClick={resumeUpload}
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center justify-center gap-2"
                >
                  <Play className="w-4 h-4" />
                  Resume
                </button>
              )}

              {progress.status !== 'completed' && progress.status !== 'cancelled' && (
                <button
                  onClick={cancelUpload}
                  className="px-4 py-2 border border-red-300 dark:border-red-600 text-red-700 dark:text-red-300 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors flex items-center gap-2"
                >
                  <XCircle className="w-4 h-4" />
                  Cancel Upload
                </button>
              )}

              {progress.status === 'completed' && (
                <button
                  onClick={handleClose}
                  className="flex-1 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors flex items-center justify-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  Done
                </button>
              )}
            </div>
          </div>
        )}

        {/* Info */}
        <div className="mt-6 p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
          <div className="flex items-start gap-3">
            <FileWarning className="w-5 h-5 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-medium text-blue-900 dark:text-blue-100">
                Multipart Upload Benefits
              </p>
              <ul className="mt-2 space-y-1 text-sm text-blue-800 dark:text-blue-200">
                <li>• Upload files up to 5GB</li>
                <li>• Pause and resume at any time</li>
                <li>• Automatic retry on network errors</li>
                <li>• Resume after page refresh</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
