'use client';

import { Upload, Pause, Play, Wifi, WifiOff, Clock, CheckCircle2, AlertCircle, Trash2 } from 'lucide-react';
import { useState, useEffect } from 'react';

export interface UploadStats {
  queued: number;
  uploading: number;
  completed: number;
  failed: number;
  uploadSpeed: number; // bytes/second
  paused: boolean;
  totalSize: number; // bytes
  uploadedSize: number; // bytes
}

interface UploadControlsProps {
  stats: UploadStats;
  onPause: () => void;
  onResume: () => void;
  onRetryFailed: () => void;
  onClearCompleted: () => void;
  uploadSchedule?: 'always' | 'wifi-only' | 'scheduled';
  onScheduleChange?: (schedule: 'always' | 'wifi-only' | 'scheduled') => void;
}

export default function UploadControls({
  stats,
  onPause,
  onResume,
  onRetryFailed,
  onClearCompleted,
  uploadSchedule = 'always',
  onScheduleChange,
}: UploadControlsProps) {
  const [isWiFi, setIsWiFi] = useState(true);
  const [showScheduleOptions, setShowScheduleOptions] = useState(false);

  useEffect(() => {
    checkConnection();
  }, []);

  const checkConnection = async () => {
    if ('connection' in navigator) {
      const conn = (navigator as any).connection;
      setIsWiFi(conn?.effectiveType !== 'cellular' && conn?.effectiveType !== '2g' && conn?.effectiveType !== '3g');
    }
  };

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
  };

  const formatSpeed = (bytesPerSecond: number): string => {
    return `${formatBytes(bytesPerSecond)}/s`;
  };

  const getUploadProgress = (): number => {
    if (stats.totalSize === 0) return 0;
    return (stats.uploadedSize / stats.totalSize) * 100;
  };

  const getETA = (): string => {
    if (stats.uploadSpeed === 0 || stats.paused) return '--';
    const remainingBytes = stats.totalSize - stats.uploadedSize;
    const seconds = remainingBytes / stats.uploadSpeed;

    if (seconds < 60) return `${Math.round(seconds)}s`;
    if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
    return `${Math.round(seconds / 3600)}h`;
  };

  const shouldUpload = (): boolean => {
    if (uploadSchedule === 'always') return true;
    if (uploadSchedule === 'wifi-only') return isWiFi;
    // For 'scheduled', check time (implement custom logic)
    return true;
  };

  const isActive = stats.uploading > 0 || stats.queued > 0;
  const progress = getUploadProgress();

  return (
    <div className="space-y-4">
      {/* Main Upload Status Card */}
      <div className="bg-[#2a2d45] border border-white/10 rounded-xl p-4">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Upload className="w-5 h-5 text-purple-400" />
            <h3 className="text-white font-medium text-sm">Upload Queue</h3>
          </div>

          {/* Pause/Resume Button */}
          <button
            onClick={stats.paused ? onResume : onPause}
            disabled={!isActive}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              !isActive
                ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
                : stats.paused
                ? 'bg-green-500/20 text-green-300 hover:bg-green-500/30 border border-green-500/30'
                : 'bg-yellow-500/20 text-yellow-300 hover:bg-yellow-500/30 border border-yellow-500/30'
            }`}
          >
            {stats.paused ? (
              <>
                <Play className="w-3.5 h-3.5" />
                Resume
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" />
                Pause
              </>
            )}
          </button>
        </div>

        {/* Progress Bar */}
        {isActive && (
          <div className="mb-4">
            <div className="w-full h-2 bg-black/20 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all ${
                  stats.paused ? 'bg-gray-500' : 'bg-purple-500'
                }`}
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="flex items-center justify-between mt-2 text-xs">
              <span className="text-gray-400">
                {formatBytes(stats.uploadedSize)} / {formatBytes(stats.totalSize)}
              </span>
              <span className="text-purple-400">{progress.toFixed(1)}%</span>
            </div>
          </div>
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-2 gap-3 mb-3">
          {/* Queued */}
          <div className="bg-[#1a1d2e]/50 rounded-lg p-3">
            <div className="flex items-center gap-2 mb-1">
              <Clock className="w-4 h-4 text-gray-400" />
              <span className="text-xs text-gray-400">Queued</span>
            </div>
            <div className="text-lg font-bold text-white">{stats.queued}</div>
          </div>

          {/* Uploading */}
          <div className="bg-[#1a1d2e]/50 rounded-lg p-3">
            <div className="flex items-center gap-2 mb-1">
              <Upload className="w-4 h-4 text-purple-400" />
              <span className="text-xs text-gray-400">Uploading</span>
            </div>
            <div className="text-lg font-bold text-purple-400">{stats.uploading}</div>
          </div>

          {/* Completed */}
          <div className="bg-[#1a1d2e]/50 rounded-lg p-3">
            <div className="flex items-center gap-2 mb-1">
              <CheckCircle2 className="w-4 h-4 text-green-400" />
              <span className="text-xs text-gray-400">Completed</span>
            </div>
            <div className="text-lg font-bold text-green-400">{stats.completed}</div>
          </div>

          {/* Failed */}
          <div className="bg-[#1a1d2e]/50 rounded-lg p-3">
            <div className="flex items-center gap-2 mb-1">
              <AlertCircle className="w-4 h-4 text-red-400" />
              <span className="text-xs text-gray-400">Failed</span>
            </div>
            <div className="text-lg font-bold text-red-400">{stats.failed}</div>
          </div>
        </div>

        {/* Upload Speed & ETA */}
        {isActive && !stats.paused && (
          <div className="flex items-center justify-between text-sm pt-3 border-t border-white/10">
            <div className="flex items-center gap-2">
              <span className="text-gray-400">Speed:</span>
              <span className="text-white font-medium">{formatSpeed(stats.uploadSpeed)}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-gray-400">ETA:</span>
              <span className="text-white font-medium">{getETA()}</span>
            </div>
          </div>
        )}

        {/* Paused State */}
        {stats.paused && isActive && (
          <div className="flex items-center gap-2 p-3 bg-yellow-500/10 border border-yellow-500/20 rounded-lg mt-3">
            <Pause className="w-4 h-4 text-yellow-400" />
            <span className="text-xs text-yellow-300">Upload paused. Click Resume to continue.</span>
          </div>
        )}
      </div>

      {/* Upload Schedule */}
      {onScheduleChange && (
        <div className="bg-[#2a2d45] border border-white/10 rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <label className="text-white font-medium text-sm">Upload Schedule</label>
            {isWiFi ? (
              <div className="flex items-center gap-1.5 text-xs text-green-400">
                <Wifi className="w-4 h-4" />
                <span>WiFi</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-xs text-yellow-400">
                <WifiOff className="w-4 h-4" />
                <span>Cellular</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2">
            <button
              onClick={() => onScheduleChange('always')}
              className={`px-3 py-2.5 rounded-lg text-left transition-all ${
                uploadSchedule === 'always'
                  ? 'bg-white/15 border border-white/30'
                  : 'bg-[#1a1d2e]/50 border border-white/10 hover:bg-white/10'
              }`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-white">Always Upload</div>
                  <div className="text-xs text-gray-400 mt-0.5">
                    Upload immediately (uses mobile data)
                  </div>
                </div>
                {uploadSchedule === 'always' && (
                  <div className="w-2 h-2 bg-purple-500 rounded-full" />
                )}
              </div>
            </button>

            <button
              onClick={() => onScheduleChange('wifi-only')}
              className={`px-3 py-2.5 rounded-lg text-left transition-all ${
                uploadSchedule === 'wifi-only'
                  ? 'bg-white/15 border border-white/30'
                  : 'bg-[#1a1d2e]/50 border border-white/10 hover:bg-white/10'
              }`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-white">WiFi Only</div>
                  <div className="text-xs text-gray-400 mt-0.5">
                    Save mobile data, upload when on WiFi
                  </div>
                </div>
                {uploadSchedule === 'wifi-only' && (
                  <div className="w-2 h-2 bg-purple-500 rounded-full" />
                )}
              </div>
            </button>

            <button
              onClick={() => onScheduleChange('scheduled')}
              className={`px-3 py-2.5 rounded-lg text-left transition-all ${
                uploadSchedule === 'scheduled'
                  ? 'bg-white/15 border border-white/30'
                  : 'bg-[#1a1d2e]/50 border border-white/10 hover:bg-white/10'
              }`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-white">Scheduled</div>
                  <div className="text-xs text-gray-400 mt-0.5">
                    Upload during specific hours
                  </div>
                </div>
                {uploadSchedule === 'scheduled' && (
                  <div className="w-2 h-2 bg-purple-500 rounded-full" />
                )}
              </div>
            </button>
          </div>

          {uploadSchedule === 'wifi-only' && !isWiFi && (
            <div className="mt-3 p-3 bg-yellow-500/10 border border-yellow-500/20 rounded-lg">
              <div className="flex items-center gap-2 text-xs text-yellow-300">
                <WifiOff className="w-4 h-4" />
                <span>Upload paused (cellular connection). Will resume on WiFi.</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="flex gap-2">
        {stats.failed > 0 && (
          <button
            onClick={onRetryFailed}
            className="flex-1 bg-red-500/20 hover:bg-red-500/30 border border-red-500/30 text-red-300 px-4 py-2.5 rounded-lg text-xs font-medium transition-all flex items-center justify-center gap-2"
          >
            <AlertCircle className="w-4 h-4" />
            Retry Failed ({stats.failed})
          </button>
        )}

        {stats.completed > 0 && (
          <button
            onClick={onClearCompleted}
            className="flex-1 bg-gray-700/50 hover:bg-gray-700 border border-white/10 text-gray-300 px-4 py-2.5 rounded-lg text-xs font-medium transition-all flex items-center justify-center gap-2"
          >
            <Trash2 className="w-4 h-4" />
            Clear Completed
          </button>
        )}
      </div>
    </div>
  );
}
