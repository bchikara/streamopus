'use client';

import { logger } from '@/lib/logger';

import { HardDrive, AlertTriangle, TrendingUp, Clock } from 'lucide-react';
import { useEffect, useState } from 'react';

export interface StorageEstimateProps {
  videoQuality: string;
  audioQuality: string;
  participants: number;
  estimatedDuration: number; // minutes
  separateStreams?: boolean; // Record screen share, camera separately
}

interface StorageData {
  videoSize: number; // bytes per participant
  audioSize: number; // bytes per participant
  totalPerParticipant: number;
  totalSession: number;
  browserQuota: number;
  browserUsage: number;
  availableSpace: number;
}

export default function StorageEstimate({
  videoQuality,
  audioQuality,
  participants,
  estimatedDuration,
  separateStreams = true,
}: StorageEstimateProps) {
  const [storageData, setStorageData] = useState<StorageData>({
    videoSize: 0,
    audioSize: 0,
    totalPerParticipant: 0,
    totalSession: 0,
    browserQuota: 0,
    browserUsage: 0,
    availableSpace: 0,
  });

  useEffect(() => {
    calculateStorage();
    checkBrowserStorage();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recalc only on the listed inputs; helpers are stable closures defined below
  }, [videoQuality, audioQuality, participants, estimatedDuration]);

  const calculateStorage = () => {
    // Video bitrates (bytes per second)
    const videoBitrates: Record<string, number> = {
      low: 62_500, // 0.5 Mbps = 500,000 bits/s = 62,500 bytes/s
      medium: 312_500, // 2.5 Mbps
      high: 625_000, // 5 Mbps
      maximum: 1_250_000, // 10 Mbps
      lossless: 2_500_000, // 20 Mbps
    };

    // Audio bitrates (bytes per second)
    const audioBitrates: Record<string, number> = {
      voice: 8_000, // 64 kbps
      high: 24_000, // 192 kbps
      maximum: 40_000, // 320 kbps
      lossless: 192_000, // 1.5 Mbps
    };

    const durationSeconds = estimatedDuration * 60;
    const videoBitrate = videoBitrates[videoQuality] || videoBitrates.medium;
    const audioBitrate = audioBitrates[audioQuality] || audioBitrates.voice;

    const videoSize = videoBitrate * durationSeconds;
    const audioSize = audioBitrate * durationSeconds;

    // If recording separate streams (camera + screen), multiply by 2
    const streamsMultiplier = separateStreams ? 2 : 1;
    const totalPerParticipant = (videoSize * streamsMultiplier) + audioSize;
    const totalSession = totalPerParticipant * participants;

    setStorageData((prev) => ({
      ...prev,
      videoSize,
      audioSize,
      totalPerParticipant,
      totalSession,
    }));
  };

  const checkBrowserStorage = async () => {
    if ('storage' in navigator && 'estimate' in navigator.storage) {
      try {
        const estimate = await navigator.storage.estimate();
        const quota = estimate.quota || 0;
        const usage = estimate.usage || 0;
        const available = quota - usage;

        setStorageData((prev) => ({
          ...prev,
          browserQuota: quota,
          browserUsage: usage,
          availableSpace: available,
        }));
      } catch (error) {
        logger.error('Failed to estimate storage:', error);
      }
    }
  };

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
  };

  const getStorageWarningLevel = (): 'safe' | 'warning' | 'critical' => {
    const percentUsed = (storageData.totalSession / storageData.availableSpace) * 100;
    if (percentUsed > 80) return 'critical';
    if (percentUsed > 50) return 'warning';
    return 'safe';
  };

  const warningLevel = getStorageWarningLevel();
  const percentUsed = storageData.availableSpace > 0
    ? (storageData.totalSession / storageData.availableSpace) * 100
    : 0;

  const canRecord = storageData.totalSession < storageData.availableSpace;

  return (
    <div className="space-y-4">
      {/* Main Storage Card */}
      <div className="bg-cue-raised border border-white/[0.08] rounded-cue-lg p-4">
        <div className="flex items-center gap-2 mb-4">
          <HardDrive className="w-5 h-5 text-cue-lime" />
          <h3 className="text-cue-text font-medium text-sm">Storage Estimate</h3>
          <div className="ml-auto text-xs text-cue-muted">
            {estimatedDuration} min • {participants} participant{participants > 1 ? 's' : ''}
          </div>
        </div>

        {/* Storage Breakdown */}
        <div className="space-y-3">
          {/* Per Participant */}
          <div className="flex items-center justify-between text-sm">
            <span className="text-cue-muted">Per participant</span>
            <span className="text-cue-text font-medium">{formatBytes(storageData.totalPerParticipant)}</span>
          </div>

          {/* Video */}
          <div className="flex items-center justify-between text-xs pl-4">
            <span className="text-cue-faint">
              Video ({videoQuality}){separateStreams && ' × 2 streams'}
            </span>
            <span className="text-cue-muted">
              {formatBytes(storageData.videoSize * (separateStreams ? 2 : 1))}
            </span>
          </div>

          {/* Audio */}
          <div className="flex items-center justify-between text-xs pl-4">
            <span className="text-cue-faint">Audio ({audioQuality})</span>
            <span className="text-cue-muted">{formatBytes(storageData.audioSize)}</span>
          </div>

          <div className="border-t border-white/[0.08] pt-3">
            {/* Total Session */}
            <div className="flex items-center justify-between">
              <span className="text-cue-text font-medium text-sm">Total Session</span>
              <span className="text-cue-text font-bold text-lg">{formatBytes(storageData.totalSession)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Browser Storage Status */}
      {storageData.browserQuota > 0 && (
        <div className={`border rounded-cue-lg p-4 ${
          warningLevel === 'critical'
            ? 'bg-cue-danger/10 border-cue-danger/30'
            : warningLevel === 'warning'
            ? 'bg-cue-warn/10 border-cue-warn/30'
            : 'bg-cue-success/10 border-cue-success/30'
        }`}>
          <div className="flex items-start gap-3">
            {warningLevel === 'critical' ? (
              <AlertTriangle className="w-5 h-5 text-cue-danger flex-shrink-0 mt-0.5" />
            ) : warningLevel === 'warning' ? (
              <Clock className="w-5 h-5 text-cue-warn flex-shrink-0 mt-0.5" />
            ) : (
              <TrendingUp className="w-5 h-5 text-cue-success flex-shrink-0 mt-0.5" />
            )}

            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-cue-text mb-1">
                {warningLevel === 'critical'
                  ? 'Not Enough Storage'
                  : warningLevel === 'warning'
                  ? 'Limited Storage'
                  : 'Sufficient Storage'}
              </div>

              {/* Progress Bar */}
              <div className="w-full h-2 bg-black/20 rounded-full overflow-hidden mb-2">
                <div
                  className={`h-full transition-all ${
                    warningLevel === 'critical'
                      ? 'bg-cue-danger'
                      : warningLevel === 'warning'
                      ? 'bg-cue-warn'
                      : 'bg-cue-success'
                  }`}
                  style={{ width: `${Math.min(percentUsed, 100)}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-cue-muted">
                  {formatBytes(storageData.totalSession)} of {formatBytes(storageData.availableSpace)} available
                </span>
                <span className={
                  warningLevel === 'critical'
                    ? 'text-cue-danger'
                    : warningLevel === 'warning'
                    ? 'text-cue-warn'
                    : 'text-cue-success'
                }>
                  {percentUsed.toFixed(1)}%
                </span>
              </div>

              {/* Warning Messages */}
              {!canRecord && (
                <div className="mt-2 text-xs text-cue-danger">
                  Not enough space to record. Free up {formatBytes(storageData.totalSession - storageData.availableSpace)} or reduce quality.
                </div>
              )}

              {warningLevel === 'warning' && canRecord && (
                <div className="mt-2 text-xs text-cue-warn">
                  Recording will use {percentUsed.toFixed(0)}% of available storage. Consider lowering quality for longer recordings.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Storage Tips */}
      <div className="bg-cue-raised/50 border border-white/[0.08] rounded-cue p-3">
        <div className="text-xs text-cue-muted space-y-2">
          <div className="flex items-start gap-2">
            <span className="text-cue-lime">•</span>
            <span>Chunks are uploaded in the background and auto-deleted after upload</span>
          </div>
          <div className="flex items-start gap-2">
            <span className="text-cue-lime">•</span>
            <span>If storage fills up, uploads will pause recording to preserve data</span>
          </div>
          <div className="flex items-start gap-2">
            <span className="text-cue-lime">•</span>
            <span>Lower quality uses less storage and uploads faster</span>
          </div>
        </div>
      </div>
    </div>
  );
}
