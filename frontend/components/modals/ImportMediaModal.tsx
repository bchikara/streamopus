'use client';

import React, { useState, useRef } from 'react';
import { X, Upload, Image, Music, Video, FileWarning, Check } from 'lucide-react';
import { useMutation } from '@apollo/client';
import { UPLOAD_VIDEO_FILE, UPLOAD_AUDIO_FILE, UPLOAD_IMAGE_FILE, UPLOAD_MEDIA_FILES } from '@/lib/graphql/uploads';

interface ImportMediaModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  onImportComplete?: () => void;
}

interface UploadFile {
  file: File;
  id: string;
  progress: number;
  status: 'pending' | 'uploading' | 'success' | 'error';
  error?: string;
  type: 'image' | 'audio' | 'video';
}

const ALLOWED_TYPES = {
  image: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'],
  audio: ['audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/flac'],
  video: ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm', 'video/x-matroska'],
};

const FILE_SIZE_LIMITS = {
  image: 10 * 1024 * 1024, // 10MB
  audio: 100 * 1024 * 1024, // 100MB
  video: 500 * 1024 * 1024, // 500MB
};

export default function ImportMediaModal({
  isOpen,
  onClose,
  projectId,
  onImportComplete,
}: ImportMediaModalProps) {
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // GraphQL mutations
  const [uploadVideoMutation] = useMutation(UPLOAD_VIDEO_FILE);
  const [uploadAudioMutation] = useMutation(UPLOAD_AUDIO_FILE);
  const [uploadImageMutation] = useMutation(UPLOAD_IMAGE_FILE);
  const [uploadFilesMutation] = useMutation(UPLOAD_MEDIA_FILES);

  if (!isOpen) return null;

  const getFileType = (file: File): 'image' | 'audio' | 'video' | null => {
    if (ALLOWED_TYPES.image.includes(file.type)) return 'image';
    if (ALLOWED_TYPES.audio.includes(file.type)) return 'audio';
    if (ALLOWED_TYPES.video.includes(file.type)) return 'video';
    return null;
  };

  const validateFile = (file: File): string | null => {
    const type = getFileType(file);

    if (!type) {
      return 'Invalid file type. Only images, audio, and video files are allowed.';
    }

    if (file.size > FILE_SIZE_LIMITS[type]) {
      const limitMB = FILE_SIZE_LIMITS[type] / (1024 * 1024);
      return `File size exceeds ${limitMB}MB limit for ${type} files.`;
    }

    return null;
  };

  const handleFiles = (selectedFiles: FileList | File[]) => {
    const fileArray = Array.from(selectedFiles);
    const newFiles: UploadFile[] = [];

    fileArray.forEach((file) => {
      const error = validateFile(file);
      const type = getFileType(file);

      newFiles.push({
        file,
        id: `${file.name}-${Date.now()}-${Math.random()}`,
        progress: 0,
        status: error ? 'error' : 'pending',
        error: error || undefined,
        type: type || 'audio',
      });
    });

    setFiles((prev) => [...prev, ...newFiles]);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFiles(e.target.files);
    }
  };

  const uploadFile = async (uploadFile: UploadFile) => {
    try {
      setFiles((prev) =>
        prev.map((f) => (f.id === uploadFile.id ? { ...f, status: 'uploading', progress: 0 } : f))
      );

      // Select the appropriate mutation based on file type
      let mutation;
      let mutationName;

      switch (uploadFile.type) {
        case 'video':
          mutation = uploadVideoMutation;
          mutationName = 'uploadVideoFile';
          break;
        case 'audio':
          mutation = uploadAudioMutation;
          mutationName = 'uploadAudioFile';
          break;
        case 'image':
          mutation = uploadImageMutation;
          mutationName = 'uploadImageFile';
          break;
        default:
          throw new Error('Invalid file type');
      }

      const { data } = await mutation({
        variables: {
          file: uploadFile.file,
          projectId,
          name: uploadFile.file.name,
        },
      });

      if (!data || !data[mutationName]) {
        throw new Error('Upload failed - no data returned');
      }

      setFiles((prev) =>
        prev.map((f) =>
          f.id === uploadFile.id ? { ...f, status: 'success', progress: 100 } : f
        )
      );
    } catch (error: any) {
      console.error('Upload error:', error);
      setFiles((prev) =>
        prev.map((f) =>
          f.id === uploadFile.id
            ? { ...f, status: 'error', error: error.message || 'Upload failed' }
            : f
        )
      );
    }
  };

  const handleUploadAll = async () => {
    const pendingFiles = files.filter((f) => f.status === 'pending');

    if (pendingFiles.length === 0) return;

    // If there are multiple files, use the uploadFiles mutation for parallel upload
    if (pendingFiles.length > 1) {
      try {
        // Mark all as uploading
        setFiles((prev) =>
          prev.map((f) =>
            pendingFiles.some((pf) => pf.id === f.id)
              ? { ...f, status: 'uploading', progress: 0 }
              : f
          )
        );

        const { data } = await uploadFilesMutation({
          variables: {
            files: pendingFiles.map((f) => f.file),
            projectId,
          },
        });

        if (data?.uploadMediaFiles) {
          // Mark all as successful
          setFiles((prev) =>
            prev.map((f) =>
              pendingFiles.some((pf) => pf.id === f.id)
                ? { ...f, status: 'success', progress: 100 }
                : f
            )
          );
        }
      } catch (error: any) {
        console.error('Bulk upload error:', error);
        // Mark all as failed
        setFiles((prev) =>
          prev.map((f) =>
            pendingFiles.some((pf) => pf.id === f.id)
              ? { ...f, status: 'error', error: error.message || 'Upload failed' }
              : f
          )
        );
      }
    } else {
      // Single file upload using type-specific mutation
      for (const file of pendingFiles) {
        await uploadFile(file);
      }
    }

    // Call completion callback
    if (onImportComplete) {
      onImportComplete();
    }
  };

  const removeFile = (id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleClose = () => {
    setFiles([]);
    onClose();
  };

  const getFileIcon = (type: 'image' | 'audio' | 'video') => {
    switch (type) {
      case 'image':
        return <Image className="w-5 h-5 text-blue-500" />;
      case 'audio':
        return <Music className="w-5 h-5 text-purple-500" />;
      case 'video':
        return <Video className="w-5 h-5 text-pink-500" />;
    }
  };

  const pendingCount = files.filter((f) => f.status === 'pending').length;
  const successCount = files.filter((f) => f.status === 'success').length;
  const errorCount = files.filter((f) => f.status === 'error').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="relative w-full max-w-3xl bg-gradient-to-br from-gray-900 via-gray-800 to-black border border-white/10 rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-white/5">
          <div>
            <h2 className="text-2xl font-semibold text-white">Import Media</h2>
            <p className="text-sm text-gray-400 mt-1">
              Upload images, audio, and video files to your project
            </p>
          </div>
          <button
            onClick={handleClose}
            className="p-2 hover:bg-white/5 rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-gray-400" />
          </button>
        </div>

        {/* Drop Zone */}
        <div className="p-6">
          <div
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            className={`relative border-2 border-dashed rounded-xl transition-all ${
              isDragging
                ? 'border-opus-purple-500 bg-opus-purple-500/10'
                : 'border-white/10 bg-white/5'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,audio/*,video/*"
              onChange={handleFileInput}
              className="hidden"
            />

            <div className="p-12 text-center">
              <Upload
                className={`w-16 h-16 mx-auto mb-4 transition-colors ${
                  isDragging ? 'text-opus-purple-500' : 'text-gray-400'
                }`}
              />
              <h3 className="text-lg font-medium text-white mb-2">
                Drop files here or click to browse
              </h3>
              <p className="text-sm text-gray-400 mb-4">
                Supports: JPG, PNG, GIF, MP3, WAV, MP4, MOV
              </p>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-6 py-2.5 bg-opus-purple-500 hover:bg-opus-purple-600 text-white rounded-lg transition-colors"
              >
                Choose Files
              </button>
            </div>
          </div>

          {/* File List */}
          {files.length > 0 && (
            <div className="mt-6 space-y-3 max-h-64 overflow-y-auto">
              {files.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center gap-3 p-4 bg-white/5 rounded-lg border border-white/5"
                >
                  {/* File Icon */}
                  <div className="flex-shrink-0">{getFileIcon(file.type)}</div>

                  {/* File Info */}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-white truncate">{file.file.name}</p>
                    <p className="text-xs text-gray-400">
                      {(file.file.size / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </div>

                  {/* Status */}
                  <div className="flex-shrink-0">
                    {file.status === 'pending' && (
                      <span className="text-xs text-gray-400">Pending</span>
                    )}
                    {file.status === 'uploading' && (
                      <div className="flex items-center gap-2">
                        <div className="w-4 h-4 border-2 border-opus-purple-500 border-t-transparent rounded-full animate-spin" />
                        <span className="text-xs text-opus-purple-500">{file.progress}%</span>
                      </div>
                    )}
                    {file.status === 'success' && (
                      <Check className="w-5 h-5 text-green-500" />
                    )}
                    {file.status === 'error' && (
                      <FileWarning className="w-5 h-5 text-red-500" />
                    )}
                  </div>

                  {/* Remove Button */}
                  {file.status !== 'uploading' && (
                    <button
                      onClick={() => removeFile(file.id)}
                      className="flex-shrink-0 p-1.5 hover:bg-white/5 rounded-lg transition-colors"
                    >
                      <X className="w-4 h-4 text-gray-400" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Stats */}
          {files.length > 0 && (
            <div className="mt-4 flex items-center gap-4 text-sm text-gray-400">
              <span>{files.length} total</span>
              {pendingCount > 0 && <span>{pendingCount} pending</span>}
              {successCount > 0 && (
                <span className="text-green-500">{successCount} uploaded</span>
              )}
              {errorCount > 0 && <span className="text-red-500">{errorCount} failed</span>}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 p-6 border-t border-white/5 bg-white/5">
          <button
            onClick={handleClose}
            className="px-6 py-2.5 text-gray-300 hover:text-white transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleUploadAll}
            disabled={pendingCount === 0}
            className={`px-6 py-2.5 rounded-lg font-medium transition-all ${
              pendingCount > 0
                ? 'bg-opus-purple-500 hover:bg-opus-purple-600 text-white'
                : 'bg-gray-700 text-gray-400 cursor-not-allowed'
            }`}
          >
            Upload {pendingCount > 0 ? `(${pendingCount})` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}
