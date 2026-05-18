'use client';

import { logger } from '@/lib/logger';

import React, { useState, useEffect } from 'react';
import {
  Circle,
  Square,
  Pause,
  Play,
  Settings,
  Upload,
  Clock,
  HardDrive,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Zap,
  Gauge
} from 'lucide-react';
import { useRecording } from '@/contexts/RecordingContext';
import { useResilientStudio as useStudio } from '@/contexts/ResilientStudioContext';
import { RecordingQualityIndicator } from './RecordingQualityIndicator';
import { RecordingQuickSettings } from './RecordingQuickSettings';
import { useDistributedRecording } from '@/hooks/useDistributedRecording';

interface RecordingControlPanelProps {
  onOpenSettings?: () => void;
}

export function RecordingControlPanel({ onOpenSettings }: RecordingControlPanelProps) {
  const {
    recordingState,
    isRecording,
    currentSession,
    currentRecording,
    lastCompletedRecording,
    uploadStats,
    uploadTiming,
    recordingMode,
    recordingTitle,
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    getRecordingDuration,
    getTotalSize,
  } = useRecording();

  const {
    sessionId,
    localStream,
    screenStream,
    audioStream
  } = useStudio();

  const { settings, updateSettings } = useDistributedRecording();

  const [duration, setDuration] = useState(0);
  const [isStarting, setIsStarting] = useState(false);
  const [showQualityIndicator, setShowQualityIndicator] = useState(true);

  // Update duration every second when recording (NOT when paused - pause should freeze time)
  useEffect(() => {
    if (recordingState === 'recording') {
      // Update immediately
      setDuration(getRecordingDuration());

      // Then update every second while recording
      const interval = setInterval(() => {
        setDuration(getRecordingDuration());
      }, 1000);
      return () => clearInterval(interval);
    } else if (recordingState === 'paused' || recordingState === 'stopped') {
      // When paused or stopped, show current duration but don't update
      setDuration(getRecordingDuration());
    } else {
      // Reset to 0 when idle
      setDuration(0);
    }
  }, [recordingState, currentSession, getRecordingDuration]);

  // Format duration as HH:MM:SS
  const formatDuration = (ms: number) => {
    const totalSeconds = Math.floor(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
      return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    }
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  };

  // Format bytes to human-readable size
  const formatSize = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
  };

  // Format upload speed
  const formatSpeed = (bytesPerSecond: number) => {
    const mbps = bytesPerSecond / (1024 * 1024);
    if (mbps < 0.1) {
      return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
    }
    return `${mbps.toFixed(2)} MB/s`;
  };

  // Handle start recording
  const handleStart = async () => {
    try {
      setIsStarting(true);

      // Prepare streams based on recording mode
      const streams: any = {};

      if (recordingMode === 'audio-video') {
        if (localStream) streams.camera = localStream;
        if (screenStream) streams.screen = screenStream;
      }

      if (audioStream) streams.audio = audioStream;

      if (Object.keys(streams).length === 0) {
        throw new Error('No streams available to record. Please enable camera/audio first.');
      }

      await startRecording(streams);
    } catch (error) {
      logger.error('Failed to start recording:', error);
      alert(error instanceof Error ? error.message : 'Failed to start recording');
    } finally {
      setIsStarting(false);
    }
  };

  // Handle stop recording
  const handleStop = async () => {
    try {
      await stopRecording();
    } catch (error) {
      logger.error('Failed to stop recording:', error);
      alert('Failed to stop recording');
    }
  };

  // Calculate upload progress
  const uploadProgress = uploadStats.totalSize > 0
    ? Math.round((uploadStats.uploadedSize / uploadStats.totalSize) * 100)
    : 0;

  const totalSize = getTotalSize();

  return (
    <div className="bg-[#0A0A0A] border border-white/10 rounded-lg overflow-hidden">
      {/* Animated Recording Bar */}
      {recordingState === 'recording' && (
        <div className="h-1 bg-gradient-to-r from-[#FF6600] via-red-500 to-[#FF6600] bg-[length:200%_100%] animate-[shimmer_2s_linear_infinite]" />
      )}

      <div className="p-4 space-y-4">
        {/* Header with Status */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {/* Animated Status Dot */}
            <div className="relative">
              <div className={`w-3 h-3 rounded-full ${
                recordingState === 'recording' ? 'bg-red-500' :
                recordingState === 'paused' ? 'bg-yellow-500' :
                'bg-gray-500'
              }`} />
              {recordingState === 'recording' && (
                <>
                  <div className="absolute inset-0 w-3 h-3 rounded-full bg-red-500 animate-ping opacity-75" />
                  <div className="absolute inset-0 w-3 h-3 rounded-full bg-red-400 animate-pulse" />
                </>
              )}
            </div>

            <div>
              <h3 className="text-white font-semibold">
                {recordingState === 'recording' ? '🔴 Recording' :
                 recordingState === 'paused' ? '⏸️ Paused' :
                 recordingState === 'stopped' ? '⏹️ Recording Stopped' :
                 '⚪ Ready to Record'}
              </h3>
              {recordingState === 'recording' && (
                <div className="text-xs text-white/40 animate-pulse">Live</div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Quality Indicator Toggle */}
            {recordingState === 'recording' && (
              <button
                onClick={() => setShowQualityIndicator(!showQualityIndicator)}
                className="p-1.5 hover:bg-white/5 rounded transition-colors"
                title="Toggle Quality Indicator"
              >
                <Gauge className={`w-4 h-4 ${showQualityIndicator ? 'text-[#FF6600]' : 'text-white/60'}`} />
              </button>
            )}

            {onOpenSettings && (
              <button
                onClick={onOpenSettings}
                className="p-1.5 hover:bg-white/5 rounded transition-colors"
                title="Advanced Recording Settings"
              >
                <Settings className="w-4 h-4 text-white/60" />
              </button>
            )}
          </div>
        </div>

        {/* Quick Settings - Show when idle */}
        {recordingState === 'idle' && (
          <RecordingQuickSettings
            currentSettings={settings}
            onSettingsChange={updateSettings}
          />
        )}

      {/* Recording Info */}
      {(isRecording || recordingState === 'paused' || recordingState === 'stopped') && (currentRecording || lastCompletedRecording) && (
        <div className="space-y-3">
          {/* Title with glowing effect when recording */}
          <div className={`text-sm p-2 rounded ${recordingState === 'recording' ? 'bg-red-500/10 border border-red-500/20' : 'bg-white/5'}`}>
            <span className="text-white/40">Title: </span>
            <span className="text-white font-medium">{(currentRecording || lastCompletedRecording)?.title}</span>
          </div>

          {/* Stats Grid with enhanced visuals */}
          <div className="grid grid-cols-2 gap-3">
            {/* Duration - Large and prominent */}
            <div className="flex items-center gap-3 bg-white/5 p-3 rounded-lg border border-white/10">
              <div className={`p-2 rounded-lg ${recordingState === 'recording' ? 'bg-red-500/20' : 'bg-[#FF6600]/20'}`}>
                <Clock className="w-5 h-5 text-[#FF6600]" />
              </div>
              <div>
                <div className="text-white/40 text-xs">Duration</div>
                <div className={`text-white font-bold text-lg ${recordingState === 'recording' ? 'tabular-nums' : ''}`}>
                  {formatDuration(duration)}
                </div>
              </div>
            </div>

            {/* Size */}
            <div className="flex items-center gap-3 bg-white/5 p-3 rounded-lg border border-white/10">
              <div className="p-2 rounded-lg bg-blue-500/20">
                <HardDrive className="w-5 h-5 text-blue-400" />
              </div>
              <div>
                <div className="text-white/40 text-xs">Size</div>
                <div className="text-white font-bold text-lg">{formatSize(totalSize)}</div>
              </div>
            </div>
          </div>

          {/* Mode & Timing */}
          <div className="flex gap-3 text-xs">
            <div>
              <span className="text-white/40">Mode: </span>
              <span className="text-white">
                {recordingMode === 'audio-video' ? 'Video + Audio' : 'Audio Only'}
              </span>
            </div>
            <div>
              <span className="text-white/40">Upload: </span>
              <span className="text-white">
                {uploadTiming === 'during' ? 'During Stream' : 'After Session'}
              </span>
            </div>
          </div>

          {/* Upload Speed - Enhanced with animation */}
          {(uploadStats.uploading > 0 || uploadStats.uploadSpeed > 0) && (
            <div className="flex items-center gap-3 p-3 bg-purple-500/10 border border-purple-500/20 rounded-lg">
              <div className="p-2 rounded-lg bg-purple-500/20">
                <Zap className="w-5 h-5 text-purple-400 animate-pulse" />
              </div>
              <div>
                <div className="text-xs text-purple-200/60">Upload Speed</div>
                <div className="text-lg font-bold text-purple-200">
                  {formatSpeed(uploadStats.uploadSpeed)}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Quality Indicator - Show when recording */}
      {showQualityIndicator && recordingState === 'recording' && (
        <RecordingQualityIndicator />
      )}

      {/* Upload Stats */}
      {(uploadStats.queued > 0 || uploadStats.uploading > 0 || uploadStats.completed > 0) && (
        <div className="space-y-2 pt-2 border-t border-white/10">
          <div className="flex items-center gap-2 text-sm">
            <Upload className="w-4 h-4 text-[#FF6600]" />
            <span className="text-white font-medium">Upload Progress</span>
          </div>

          {/* Progress Bar */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs text-white/60">
              <span>{formatSize(uploadStats.uploadedSize)} / {formatSize(uploadStats.totalSize)}</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="w-full bg-white/5 rounded-full h-1.5 overflow-hidden">
              <div
                className="bg-[#FF6600] h-full transition-all duration-300"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>

          {/* Upload Stats Grid */}
          <div className="grid grid-cols-4 gap-2 text-xs">
            <div className="flex items-center gap-1">
              <Loader2 className="w-3 h-3 text-blue-400 animate-spin" />
              <span className="text-white/60">{uploadStats.uploading}</span>
            </div>
            <div className="flex items-center gap-1">
              <Clock className="w-3 h-3 text-yellow-400" />
              <span className="text-white/60">{uploadStats.queued}</span>
            </div>
            <div className="flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 text-green-400" />
              <span className="text-white/60">{uploadStats.completed}</span>
            </div>
            <div className="flex items-center gap-1">
              <AlertCircle className="w-3 h-3 text-red-400" />
              <span className="text-white/60">{uploadStats.failed}</span>
            </div>
          </div>
        </div>
      )}

      {/* Control Buttons - Enhanced with better visual hierarchy */}
      <div className="flex gap-2 pt-2">
        {recordingState === 'idle' && (
          <button
            onClick={handleStart}
            disabled={isStarting}
            className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-[#FF6600] hover:bg-[#FF6600]/90 disabled:bg-[#FF6600]/50 text-white rounded-lg font-semibold transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-[#FF6600]/20"
          >
            {isStarting ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                Starting...
              </>
            ) : (
              <>
                <Circle className="w-5 h-5 fill-white" />
                Start Recording
              </>
            )}
          </button>
        )}

        {recordingState === 'recording' && (
          <>
            <button
              onClick={pauseRecording}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-yellow-600 hover:bg-yellow-600/90 text-white rounded-lg font-semibold transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-yellow-600/20"
            >
              <Pause className="w-5 h-5" />
              Pause
            </button>
            <button
              onClick={handleStop}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-red-600 hover:bg-red-600/90 text-white rounded-lg font-semibold transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-red-600/20"
            >
              <Square className="w-5 h-5 fill-white" />
              Stop
            </button>
          </>
        )}

        {recordingState === 'paused' && (
          <>
            <button
              onClick={resumeRecording}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-green-600 hover:bg-green-600/90 text-white rounded-lg font-semibold transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-green-600/20"
            >
              <Play className="w-5 h-5 fill-white" />
              Resume
            </button>
            <button
              onClick={handleStop}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-red-600 hover:bg-red-600/90 text-white rounded-lg font-semibold transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-red-600/20"
            >
              <Square className="w-5 h-5 fill-white" />
              Stop
            </button>
          </>
        )}

        {recordingState === 'stopped' && (
          <button
            onClick={handleStart}
            disabled={isStarting}
            className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-[#FF6600] hover:bg-[#FF6600]/90 disabled:bg-[#FF6600]/50 text-white rounded-lg font-semibold transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-[#FF6600]/20"
          >
            {isStarting ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                Starting...
              </>
            ) : (
              <>
                <Circle className="w-5 h-5 fill-white" />
                New Recording
              </>
            )}
          </button>
        )}
      </div>

      {/* Helpful Info */}
      {recordingState === 'idle' && (
        <div className="text-xs text-white/40 text-center p-2 bg-white/5 rounded">
          💡 Make sure your camera/audio is enabled before recording
        </div>
      )}

      {/* Recording Active Indicator */}
      {recordingState === 'recording' && (
        <div className="flex items-center justify-center gap-2 text-xs text-red-400 bg-red-500/10 p-2 rounded border border-red-500/20">
          <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
          Recording in progress - Don't close this window
        </div>
      )}
      </div>
    </div>
  );
}
