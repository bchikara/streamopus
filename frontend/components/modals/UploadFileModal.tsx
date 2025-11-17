'use client';

import React, { useState, useRef } from 'react';
import { X, Video } from 'lucide-react';
import { useMutation } from '@apollo/client/react';
import { UPLOAD_AUDIO_FILE, UPLOAD_VIDEO_FILE } from '@/lib/graphql/uploads';

interface UploadFileModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  onUploadComplete?: () => void;
}

interface UploadedFile {
  file: File;
  preview?: string;
}

const ALLOWED_TYPES = {
  audio: ['audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/flac'],
  video: ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm', 'video/x-matroska'],
};

const FILE_SIZE_LIMITS = {
  audio: 100 * 1024 * 1024, // 100MB
  video: 500 * 1024 * 1024, // 500MB
};

export default function UploadFileModal({
  isOpen,
  onClose,
  projectId,
  onUploadComplete,
}: UploadFileModalProps) {
  const [uploadedFile, setUploadedFile] = useState<UploadedFile | null>(null);
  const [speakerCount, setSpeakerCount] = useState(1);
  const [speakerName, setSpeakerName] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploadAudioFile, { loading: uploadingAudio }] = useMutation(UPLOAD_AUDIO_FILE);
  const [uploadVideoFile, { loading: uploadingVideo }] = useMutation(UPLOAD_VIDEO_FILE);

  const isUploading = uploadingAudio || uploadingVideo;

  if (!isOpen) return null;

  const getFileType = (file: File): 'audio' | 'video' | null => {
    if (ALLOWED_TYPES.audio.includes(file.type)) return 'audio';
    if (ALLOWED_TYPES.video.includes(file.type)) return 'video';
    return null;
  };

  const validateFile = (file: File): string | null => {
    const type = getFileType(file);

    if (!type) {
      return 'Invalid file type. Only audio and video files are allowed.';
    }

    if (file.size > FILE_SIZE_LIMITS[type]) {
      const limitMB = FILE_SIZE_LIMITS[type] / (1024 * 1024);
      return `File size exceeds ${limitMB}MB limit for ${type} files.`;
    }

    return null;
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const error = validateFile(file);
    if (error) {
      alert(error);
      return;
    }

    setUploadedFile({ file });
  };

  const handleRemoveFile = () => {
    setUploadedFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleUpload = async () => {
    if (!uploadedFile) return;

    const fileType = getFileType(uploadedFile.file);
    if (!fileType) {
      alert('Invalid file type');
      return;
    }

    try {
      // Use appropriate GraphQL mutation based on file type
      if (fileType === 'audio') {
        await uploadAudioFile({
          variables: {
            file: uploadedFile.file,
            projectId,
            name: uploadedFile.file.name,
          },
        });
      } else {
        await uploadVideoFile({
          variables: {
            file: uploadedFile.file,
            projectId,
            name: uploadedFile.file.name,
          },
        });
      }

      // Success!
      if (onUploadComplete) {
        onUploadComplete();
      }

      // Reset and close
      handleClose();
    } catch (error: any) {
      alert(error.message || 'Failed to upload file');
    }
  };

  const handleClose = () => {
    setUploadedFile(null);
    setSpeakerCount(1);
    setSpeakerName('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    onClose();
  };

  const formatFileSize = (bytes: number): string => {
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="relative w-full max-w-xl bg-[#1a1d29] rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-white/10">
          <div>
            <h2 className="text-2xl font-semibold text-white">Upload File</h2>
            <p className="text-sm text-gray-400 mt-1">Add audio or video to your project</p>
          </div>
          <button
            onClick={handleClose}
            className="p-2 hover:bg-white/5 rounded-lg transition-colors"
            disabled={isUploading}
          >
            <X className="w-5 h-5 text-gray-400" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {/* File Input (Hidden) */}
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/*"
            onChange={handleFileSelect}
            className="hidden"
          />

          {/* File Display or Upload Button */}
          {!uploadedFile ? (
            <button
              onClick={() => fileInputRef.current?.click()}
              className="w-full p-8 border-2 border-dashed border-white/20 rounded-xl hover:border-opus-purple-500/50 hover:bg-opus-purple-500/5 transition-all text-center"
            >
              <div className="text-gray-400">Click to select audio or video file</div>
            </button>
          ) : (
            <div className="flex items-center gap-4 p-4 bg-[#23272f] rounded-xl border border-white/10">
              {/* File Icon */}
              <div className="flex-shrink-0 w-16 h-16 bg-gradient-to-br from-purple-500/20 to-pink-500/20 rounded-lg flex items-center justify-center">
                <Video className="w-8 h-8 text-purple-400" />
              </div>

              {/* File Info */}
              <div className="flex-1 min-w-0">
                <p className="text-white font-medium truncate">{uploadedFile.file.name}</p>
                <p className="text-sm text-gray-400">{formatFileSize(uploadedFile.file.size)}</p>
              </div>

              {/* Remove Button */}
              <button
                onClick={handleRemoveFile}
                className="flex-shrink-0 p-2 hover:bg-white/5 rounded-lg transition-colors"
                disabled={isUploading}
              >
                <X className="w-5 h-5 text-gray-400" />
              </button>
            </div>
          )}

          {/* Speaker Count */}
          {uploadedFile && (
            <>
              <div>
                <label className="block text-white text-base font-medium mb-4">
                  How many speakers are in this recording?
                </label>
                <div className="flex items-center justify-center gap-8">
                  {/* Minus Button */}
                  <button
                    onClick={() => setSpeakerCount(Math.max(1, speakerCount - 1))}
                    className="w-14 h-14 bg-[#2a2e3a] hover:bg-[#33374a] rounded-xl flex items-center justify-center transition-colors"
                    disabled={isUploading || speakerCount <= 1}
                  >
                    <span className="text-2xl text-white">−</span>
                  </button>

                  {/* Counter Display */}
                  <div className="text-center">
                    <div className="text-5xl font-bold text-white">{speakerCount}</div>
                    <div className="text-sm text-gray-400 mt-1">
                      {speakerCount === 1 ? 'Speaker' : 'Speakers'}
                    </div>
                  </div>

                  {/* Plus Button */}
                  <button
                    onClick={() => setSpeakerCount(speakerCount + 1)}
                    className="w-14 h-14 bg-[#2a2e3a] hover:bg-[#33374a] rounded-xl flex items-center justify-center transition-colors"
                    disabled={isUploading}
                  >
                    <span className="text-2xl text-white">+</span>
                  </button>
                </div>
              </div>

              {/* Speaker Name Input */}
              <div>
                <label className="block text-white text-base font-medium mb-3">
                  Speaker name (optional)
                </label>
                <input
                  type="text"
                  value={speakerName}
                  onChange={(e) => setSpeakerName(e.target.value)}
                  placeholder="Enter speaker name"
                  className="w-full px-4 py-3 bg-[#23272f] border border-white/10 rounded-xl text-white placeholder-gray-500 focus:outline-none focus:border-opus-purple-500/50 transition-colors"
                  disabled={isUploading}
                />
                <p className="text-xs text-gray-500 mt-2">
                  Leave blank to use default naming (Speaker 1, Speaker 2, etc.)
                </p>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 p-6 border-t border-white/10 bg-[#151823]">
          <button
            onClick={handleClose}
            className="px-6 py-3 text-gray-300 hover:text-white transition-colors rounded-xl"
            disabled={isUploading}
          >
            Cancel
          </button>
          <button
            onClick={handleUpload}
            disabled={!uploadedFile || isUploading}
            className={`px-8 py-3 rounded-xl font-medium transition-all flex items-center gap-2 ${
              uploadedFile && !isUploading
                ? 'bg-opus-purple-500 hover:bg-opus-purple-600 text-white'
                : 'bg-gray-700 text-gray-400 cursor-not-allowed'
            }`}
          >
            {isUploading ? (
              <>
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Uploading...
              </>
            ) : (
              'Upload'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
