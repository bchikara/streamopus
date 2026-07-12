'use client';

import {
  Upload, Wifi, Clock, Pause, Play, RotateCcw, CheckCircle,
  AlertTriangle, Loader2, Info, Disc, HardDrive,
} from 'lucide-react';
import type { ChunkDetail, Recording, UploadStats } from '@/types/recording';

interface UploadQueuePanelProps {
  uploadStats: UploadStats;
  uploadPaused: boolean;
  setUploadPaused: (val: boolean) => void;
  pauseUploads: () => void;
  resumeUploads: () => void;
  retryFailedUploads: () => void;
  clearCompletedUploads: () => void;
  recordings: Recording[];
  chunks: ChunkDetail[];
  loadingChunks: boolean;
}

export function UploadQueuePanel({
  uploadStats,
  uploadPaused,
  setUploadPaused,
  pauseUploads,
  resumeUploads,
  retryFailedUploads,
  clearCompletedUploads,
  recordings,
  chunks,
  loadingChunks: _loadingChunks,
}: UploadQueuePanelProps) {
  const formatSize = (bytes: number) => {
    const mb = bytes / 1024 / 1024;
    return mb < 1 ? `${(bytes / 1024).toFixed(1)} KB` : `${mb.toFixed(1)} MB`;
  };

  const formatDuration = (ms: number) => {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
  };

  const statusConfig: Record<string, { bgClass: string; textColor: string; icon: React.ElementType }> = {
    recording: { bgClass: 'bg-cue-danger/10 border border-cue-danger/20', textColor: 'text-cue-danger', icon: Disc },
    paused: { bgClass: 'bg-cue-warn/10 border border-cue-warn/20', textColor: 'text-cue-warn', icon: Pause },
    stopped: { bgClass: 'bg-cue-raised/50', textColor: 'text-cue-muted', icon: CheckCircle },
    uploading: { bgClass: 'bg-cue-lime/15 border border-cue-lime/25', textColor: 'text-cue-lime', icon: Upload },
    uploaded: { bgClass: 'bg-cue-success/10 border border-cue-success/20', textColor: 'text-cue-success', icon: CheckCircle },
    failed: { bgClass: 'bg-cue-danger/10 border border-cue-danger/20', textColor: 'text-cue-danger', icon: AlertTriangle },
  };

  const chunkStatusConfig: Record<string, { bgClass: string; textColor: string; label: string; showProgress: boolean }> = {
    uploading: { bgClass: 'bg-cue-raised/50', textColor: 'text-cue-lime', label: 'Uploading...', showProgress: true },
    pending: { bgClass: 'bg-cue-raised/50 opacity-60', textColor: 'text-cue-warn', label: 'Queued', showProgress: false },
    completed: { bgClass: 'bg-cue-success/10 border border-cue-success/20', textColor: 'text-cue-success', label: 'Completed', showProgress: true },
    failed: { bgClass: 'bg-cue-danger/10 border border-cue-danger/20', textColor: 'text-cue-danger', label: 'Failed', showProgress: false },
  };

  const progressPercent = uploadStats.totalSize > 0
    ? (uploadStats.uploadedSize / uploadStats.totalSize) * 100
    : 0;

  const etaMinutes = uploadStats.uploadSpeed > 0
    ? Math.ceil((uploadStats.totalSize - uploadStats.uploadedSize) / uploadStats.uploadSpeed / 60)
    : 0;

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Queue Stats Header */}
      <div className="backdrop-blur-xl bg-white/5 border border-white/[0.08] rounded-cue-lg p-5">
        <div className="flex items-center justify-between mb-4">
          <h4 className="text-cue-text font-medium flex items-center gap-2">
            <Upload className="w-5 h-5 text-cue-lime" />
            Upload Queue
          </h4>
          <button
            onClick={() => {
              if (uploadPaused) {
                resumeUploads();
                setUploadPaused(false);
              } else {
                pauseUploads();
                setUploadPaused(true);
              }
            }}
            className={`px-4 py-2 rounded-cue text-sm font-medium transition-all flex items-center gap-2 ${
              uploadPaused
                ? 'bg-cue-success hover:bg-cue-success/90 text-cue-bg'
                : 'bg-cue-warn hover:bg-cue-warn/90 text-cue-bg'
            }`}
          >
            {uploadPaused ? (
              <>
                <Play className="w-4 h-4" />
                Resume
              </>
            ) : (
              <>
                <Pause className="w-4 h-4" />
                Pause
              </>
            )}
          </button>
        </div>

        {/* Progress Bar */}
        <div className="mb-4">
          <div className="flex items-center justify-between text-sm mb-2">
            <span className="text-cue-muted">
              {Math.round((uploadStats.uploadedSize / 1024 / 1024) * 10) / 10} MB / {Math.round((uploadStats.totalSize / 1024 / 1024) * 10) / 10} MB
            </span>
            <span className="text-cue-lime font-medium">
              {Math.round(progressPercent)}%
            </span>
          </div>
          <div className="w-full h-2 bg-cue-bg rounded-full overflow-hidden">
            <div
              className="h-full bg-cue-lime transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-4 gap-4">
          <div className="bg-cue-raised/50 rounded-cue p-3 text-center border border-white/[0.06]">
            <div className="text-2xl font-bold text-cue-warn">{uploadStats.queued}</div>
            <div className="text-xs text-cue-muted mt-1">Queued</div>
          </div>
          <div className="bg-cue-raised/50 rounded-cue p-3 text-center border border-white/[0.06]">
            <div className="text-2xl font-bold text-cue-lime">{uploadStats.uploading}</div>
            <div className="text-xs text-cue-muted mt-1">Uploading</div>
          </div>
          <div className="bg-cue-raised/50 rounded-cue p-3 text-center border border-white/[0.06]">
            <div className="text-2xl font-bold text-cue-success">{uploadStats.completed}</div>
            <div className="text-xs text-cue-muted mt-1">Completed</div>
          </div>
          <div className="bg-cue-raised/50 rounded-cue p-3 text-center border border-white/[0.06]">
            <div className="text-2xl font-bold text-cue-danger">{uploadStats.failed}</div>
            <div className="text-xs text-cue-muted mt-1">Failed</div>
          </div>
        </div>

        {/* Speed & ETA */}
        <div className="mt-4 flex items-center justify-between text-sm">
          <div className="flex items-center gap-2 text-cue-muted">
            <Wifi className="w-4 h-4" />
            <span>Speed: <span className="text-cue-text">{(uploadStats.uploadSpeed / 1024 / 1024).toFixed(2)} MB/s</span></span>
          </div>
          <div className="flex items-center gap-2 text-cue-muted">
            <Clock className="w-4 h-4" />
            <span>ETA: <span className="text-cue-text">{etaMinutes} min</span></span>
          </div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={retryFailedUploads}
          disabled={uploadStats.failed === 0}
          className="px-4 py-3 rounded-cue-lg backdrop-blur-xl bg-white/5 border border-white/[0.08] text-cue-text hover:bg-white/10 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 font-medium"
        >
          <RotateCcw className="w-4 h-4" />
          Retry Failed ({uploadStats.failed})
        </button>
        <button
          onClick={clearCompletedUploads}
          disabled={uploadStats.completed === 0}
          className="px-4 py-3 rounded-cue-lg backdrop-blur-xl bg-white/5 border border-white/[0.08] text-cue-text hover:bg-white/10 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 font-medium"
        >
          <CheckCircle className="w-4 h-4" />
          Clear Completed ({uploadStats.completed})
        </button>
      </div>

      {/* Recordings List */}
      <div className="backdrop-blur-xl bg-white/5 border border-white/[0.08] rounded-cue-lg p-5">
        <div className="flex items-center justify-between mb-4">
          <h4 className="text-cue-text font-medium">Recordings</h4>
          {(uploadStats.uploading > 0 || uploadStats.queued > 0) && (
            <Loader2 className="w-4 h-4 text-cue-lime animate-spin" />
          )}
        </div>
        <div className="space-y-3 max-h-96 overflow-y-auto">
          {recordings.length === 0 && chunks.length === 0 ? (
            <div className="text-center py-8 text-cue-faint">
              <Upload className="w-12 h-12 mx-auto mb-3 opacity-50" />
              <p className="text-sm">No recordings yet</p>
              <p className="text-xs mt-1">Start recording to see your recordings here</p>
            </div>
          ) : recordings.length > 0 ? (
            recordings.map((recording) => {
              const config = statusConfig[recording.status] || statusConfig.stopped;
              const StatusIcon = config.icon;

              const duration = recording.endTime
                ? recording.endTime - recording.startTime - (recording.pausedTime ?? 0)
                : recording.status === 'recording'
                  ? Date.now() - recording.startTime - (recording.pausedTime ?? 0)
                  : 0;

              return (
                <div key={recording.id} className={`rounded-cue p-4 backdrop-blur-xl ${config.bgClass}`}>
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <StatusIcon className={`w-4 h-4 ${config.textColor}`} />
                        <span className="text-cue-text font-medium">{recording.title}</span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-cue-muted">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatDuration(duration)}
                        </span>
                        <span className="flex items-center gap-1">
                          <HardDrive className="w-3 h-3" />
                          {formatSize(recording.totalSize)}
                        </span>
                        <span>{(recording.chunkIds?.length ?? recording.chunkCount ?? 0)} chunks</span>
                      </div>
                    </div>
                    <span className={`text-xs ${config.textColor} capitalize px-2 py-1 rounded bg-white/5`}>
                      {recording.status}
                    </span>
                  </div>

                  {(recording.status === 'uploading' || (recording.uploadProgress ?? 0) > 0) && (
                    <>
                      <div className="w-full h-1.5 bg-cue-bg rounded-full overflow-hidden mb-1">
                        <div
                          className="h-full bg-cue-lime transition-all"
                          style={{ width: `${recording.uploadProgress ?? 0}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-cue-faint">
                          {recording.uploadProgress ?? 0}% uploaded
                        </span>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          ) : (
            chunks.slice(0, 20).map((chunk) => {
              const config = chunkStatusConfig[chunk.status] || {
                bgClass: 'bg-cue-raised/50 border border-white/[0.06]',
                textColor: 'text-cue-muted',
                label: chunk.status || 'Unknown',
                showProgress: false,
              };

              return (
                <div key={chunk.id} className={`rounded-cue p-3 backdrop-blur-xl ${config.bgClass}`}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm text-cue-text font-medium truncate pr-2">
                      {chunk.id.split('_').slice(-2).join('_')}.webm
                    </span>
                    <span className={`text-xs ${config.textColor} flex items-center gap-1 flex-shrink-0`}>
                      {chunk.status === 'failed' && <AlertTriangle className="w-3 h-3" />}
                      {chunk.status === 'completed' && <CheckCircle className="w-3 h-3" />}
                      {config.label}
                    </span>
                  </div>

                  {config.showProgress && chunk.status !== 'completed' && (
                    <>
                      <div className="w-full h-1.5 bg-cue-bg rounded-full overflow-hidden mb-1">
                        <div
                          className="h-full bg-cue-lime transition-all"
                          style={{ width: `${chunk.progress}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-cue-faint">
                          {formatSize(chunk.uploadedSize)} / {formatSize(chunk.size)}
                        </span>
                        <span className="text-xs text-cue-faint">{chunk.progress}%</span>
                      </div>
                    </>
                  )}

                  {chunk.status === 'pending' && (
                    <span className="text-xs text-cue-faint">{formatSize(chunk.size)}</span>
                  )}

                  {chunk.status === 'completed' && (
                    <span className="text-xs text-cue-success">{formatSize(chunk.size)}</span>
                  )}

                  {chunk.status === 'failed' && chunk.error && (
                    <span className="text-xs text-cue-faint">{chunk.error}</span>
                  )}

                  {chunk.retryCount > 0 && (
                    <span className="text-xs text-cue-warn mt-1 block">
                      Retry attempt: {chunk.retryCount}/3
                    </span>
                  )}
                </div>
              );
            })
          )}

          {chunks.length > 20 && (
            <div className="text-center py-2 text-xs text-cue-faint">
              Showing 20 of {chunks.length} chunks
            </div>
          )}
        </div>
      </div>

      {/* Background uploads info */}
      <div className="relative backdrop-blur-xl bg-cue-raised border border-white/[0.06] rounded-cue-lg p-5 overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
        <div className="relative flex items-start gap-3">
          <Info className="w-5 h-5 text-cue-muted flex-shrink-0 mt-0.5" />
          <div className="text-sm text-cue-text">
            <p className="font-medium">Background uploads</p>
            <p className="text-cue-muted mt-1">
              Uploads continue in the background even if you minimize the browser. Completed chunks are automatically removed from local storage.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
