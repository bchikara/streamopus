import { logger } from '@/lib/logger';
import React, { useCallback, useEffect, useState } from 'react';
import { uploadQueueManager, UploadStats } from '@/lib/upload/UploadQueueManager';
import { indexedDBManager, StoredChunk } from '@/lib/storage/IndexedDBManager';
import { CheckCircle, Upload, AlertCircle, Pause, Play } from 'lucide-react';

interface ParticipantUploadProgress {
  participantId: string;
  participantName: string;
  totalChunks: number;
  completedChunks: number;
  uploadingChunks: number;
  failedChunks: number;
  percentage: number;
  isComplete: boolean;
  streamTypes: Set<string>; // camera, screen, audio
}

interface RecordingUploadSidebarProps {
  recordingId: string;
  participants: Map<string, { participantId: string; userName: string }>;
  isRecording: boolean; // true if still recording, false if stopped
}

export const RecordingUploadSidebar: React.FC<RecordingUploadSidebarProps> = ({
  recordingId,
  participants,
  isRecording,
}) => {
  const [participantProgress, setParticipantProgress] = useState<Map<string, ParticipantUploadProgress>>(new Map());
  const [globalStats, setGlobalStats] = useState<UploadStats | null>(null);
  const [allComplete, setAllComplete] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  // Calculate per-participant progress from chunks
  const calculateProgress = useCallback(async () => {
    try {
      const chunks = await indexedDBManager.getRecordingChunks(recordingId);

      // Group chunks by participantId
      const participantChunks = new Map<string, StoredChunk[]>();
      chunks.forEach((chunk) => {
        const existing = participantChunks.get(chunk.participantId) || [];
        existing.push(chunk);
        participantChunks.set(chunk.participantId, existing);
      });

      // Calculate progress for each participant
      const progressMap = new Map<string, ParticipantUploadProgress>();
      let totalComplete = 0;
      let totalParticipants = 0;

      participantChunks.forEach((chunks, participantId) => {
        const participant = participants.get(participantId);
        const participantName = participant?.userName || `Participant ${participantId.slice(0, 8)}`;

        const totalChunks = chunks.length;
        const completedChunks = chunks.filter((c) => c.uploadStatus === 'completed').length;
        const uploadingChunks = chunks.filter((c) => c.uploadStatus === 'uploading').length;
        const failedChunks = chunks.filter((c) => c.uploadStatus === 'failed').length;
        const percentage = totalChunks > 0 ? (completedChunks / totalChunks) * 100 : 0;
        const isComplete = completedChunks === totalChunks && totalChunks > 0;

        // Collect unique stream types
        const streamTypes = new Set(chunks.map((c) => c.streamType));

        progressMap.set(participantId, {
          participantId,
          participantName,
          totalChunks,
          completedChunks,
          uploadingChunks,
          failedChunks,
          percentage,
          isComplete,
          streamTypes,
        });

        if (isComplete) totalComplete++;
        totalParticipants++;
      });

      setParticipantProgress(progressMap);
      setAllComplete(totalComplete === totalParticipants && totalParticipants > 0);
    } catch (error) {
      logger.error('[RecordingUploadSidebar] Failed to calculate progress:', error);
    }
  }, [recordingId, participants]);

  // Subscribe to upload status changes
  useEffect(() => {
    // Initial calculation
    calculateProgress();

    // Subscribe to updates
    const unsubscribe = uploadQueueManager.onStatusChange((stats) => {
      setGlobalStats(stats);
      calculateProgress();
    });

    // Refresh every 2 seconds while uploading
    const interval = setInterval(() => {
      calculateProgress();
    }, 2000);

    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [calculateProgress]);

  // Format bytes to human-readable
  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  // Format upload speed
  const formatSpeed = (bytesPerSecond: number): string => {
    return `${formatBytes(bytesPerSecond)}/s`;
  };

  // Handle pause/resume
  const handlePauseResume = () => {
    if (isPaused) {
      uploadQueueManager.resume();
      setIsPaused(false);
    } else {
      uploadQueueManager.pause();
      setIsPaused(true);
    }
  };

  return (
    <div className="fixed right-0 top-16 bottom-0 w-80 bg-cue-surface border-l border-white/[0.08] shadow-cue-panel z-40 overflow-y-auto">
      {/* Header */}
      <div className="sticky top-0 bg-cue-surface backdrop-blur-sm border-b border-white/[0.08] p-4 z-10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Upload className="w-5 h-5 text-cue-lime" />
            <h3 className="text-cue-text font-semibold">Upload Progress</h3>
          </div>
          <div className="flex items-center gap-2">
            {/* Pause/Resume Button */}
            {!allComplete && (
              <button
                onClick={handlePauseResume}
                className="p-2 rounded-cue bg-cue-raised hover:bg-cue-overlay transition-colors border border-white/[0.08]"
                title={isPaused ? 'Resume uploads' : 'Pause uploads'}
              >
                {isPaused ? (
                  <Play className="w-4 h-4 text-cue-success" />
                ) : (
                  <Pause className="w-4 h-4 text-cue-warn" />
                )}
              </button>
            )}
            {allComplete && (
              <CheckCircle className="w-5 h-5 text-cue-success" />
            )}
          </div>
        </div>

        {/* Global Stats */}
        {globalStats && (
          <div className="mt-3 space-y-1">
            <div className="flex items-center justify-between text-xs text-cue-muted">
              <span>Total Progress</span>
              <span className="text-cue-text font-medium">
                {globalStats.totalSize > 0
                  ? Math.round((globalStats.uploadedSize / globalStats.totalSize) * 100)
                  : 0}
                %
              </span>
            </div>
            <div className="h-1.5 bg-cue-raised rounded-full overflow-hidden">
              <div
                className="h-full bg-cue-lime transition-all duration-300 rounded-full"
                style={{
                  width: `${globalStats.totalSize > 0 ? (globalStats.uploadedSize / globalStats.totalSize) * 100 : 0}%`,
                }}
              />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-cue-faint">
                {formatBytes(globalStats.uploadedSize)} / {formatBytes(globalStats.totalSize)}
              </span>
              {globalStats.uploadSpeed > 0 && (
                <span className="text-cue-faint">{formatSpeed(globalStats.uploadSpeed)}</span>
              )}
            </div>
          </div>
        )}

        {/* Status indicators */}
        <div className="mt-2 space-y-1">
          {isRecording && (
            <div className="flex items-center gap-2 text-xs text-cue-warn">
              <div className="w-2 h-2 rounded-full bg-cue-warn animate-pulse" />
              Recording in progress
            </div>
          )}
          {isPaused && (
            <div className="flex items-center gap-2 text-xs text-cue-warn">
              <Pause className="w-3 h-3" />
              Uploads paused
            </div>
          )}
        </div>
      </div>

      {/* Per-Participant Progress */}
      <div className="p-4 space-y-4">
        {Array.from(participantProgress.values()).map((progress) => (
          <div
            key={progress.participantId}
            className="bg-cue-raised rounded-cue p-4 border border-white/[0.08] hover:border-white/[0.12] transition-colors"
          >
            {/* Participant Name */}
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-cue-lime flex items-center justify-center text-cue-bg text-xs font-bold">
                  {progress.participantName.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div className="text-sm font-medium text-cue-text">{progress.participantName}</div>
                  <div className="text-xs text-cue-muted">
                    {Array.from(progress.streamTypes).join(', ')}
                  </div>
                </div>
              </div>
              {progress.isComplete && (
                <CheckCircle className="w-5 h-5 text-cue-success flex-shrink-0" />
              )}
            </div>

            {/* Progress Bar */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-cue-muted">
                  {progress.completedChunks} / {progress.totalChunks} chunks
                </span>
                <span className="text-cue-text font-medium">{Math.round(progress.percentage)}%</span>
              </div>
              <div className="h-1.5 bg-cue-raised rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 rounded-full ${
                    progress.isComplete
                      ? 'bg-cue-success'
                      : 'bg-cue-lime'
                  }`}
                  style={{ width: `${progress.percentage}%` }}
                />
              </div>
            </div>

            {/* Status */}
            <div className="mt-2 flex items-center justify-between text-xs">
              {progress.isComplete ? (
                <span className="text-cue-success flex items-center gap-1">
                  <CheckCircle className="w-3 h-3" />
                  Successfully uploaded
                </span>
              ) : progress.failedChunks > 0 ? (
                <span className="text-cue-danger flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" />
                  {progress.failedChunks} failed
                </span>
              ) : progress.uploadingChunks > 0 ? (
                <span className="text-cue-lime flex items-center gap-1">
                  <Upload className="w-3 h-3 animate-pulse" />
                  Uploading {progress.uploadingChunks} chunks...
                </span>
              ) : (
                <span className="text-cue-faint">Waiting...</span>
              )}
            </div>
          </div>
        ))}

        {participantProgress.size === 0 && (
          <div className="text-center py-8 text-cue-faint">
            <Upload className="w-12 h-12 mx-auto mb-2 opacity-50" />
            <p className="text-sm">No upload data yet</p>
            <p className="text-xs mt-1">Start recording to see progress</p>
          </div>
        )}
      </div>

      {/* All Complete Banner */}
      {allComplete && (
        <div className="sticky bottom-0 bg-cue-success/10 border-t border-cue-success/25 p-4">
          <div className="bg-cue-success/15 border border-cue-success/25 rounded-cue p-3 text-center">
            <CheckCircle className="w-6 h-6 text-cue-success mx-auto mb-2" />
            <div className="text-sm font-medium text-cue-success">All uploads complete!</div>
            <div className="text-xs text-cue-success/70 mt-1">
              {globalStats && `${formatBytes(globalStats.totalSize)} uploaded successfully`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
