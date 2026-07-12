'use client';

import React, { useState, useEffect } from 'react';
import { Activity, Wifi, WifiOff, AlertTriangle } from 'lucide-react';
import { useRecording } from '@/contexts/RecordingContext';

export interface QualityMetrics {
  audioLevel: number; // 0-100
  videoQuality: 'excellent' | 'good' | 'fair' | 'poor';
  bandwidth: number; // Mbps
  fps: number;
  bitrate: number; // kbps
}

interface RecordingQualityIndicatorProps {
  className?: string;
}

export function RecordingQualityIndicator({ className = '' }: RecordingQualityIndicatorProps) {
  const { recordingState } = useRecording();
  const [metrics, setMetrics] = useState<QualityMetrics>({
    audioLevel: 0,
    videoQuality: 'good',
    bandwidth: 0,
    fps: 0,
    bitrate: 0,
  });

  // Simulate quality metrics (replace with real metrics in production)
  useEffect(() => {
    if (recordingState === 'recording') {
      const qualities: QualityMetrics['videoQuality'][] = ['excellent', 'good', 'fair', 'poor'];
      const interval = setInterval(() => {
        setMetrics({
          audioLevel: Math.random() * 100,
          videoQuality: qualities[Math.floor(Math.random() * 4)],
          bandwidth: 2 + Math.random() * 3,
          fps: 28 + Math.floor(Math.random() * 4),
          bitrate: 2000 + Math.random() * 1000,
        });
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [recordingState]);

  if (recordingState !== 'recording') return null;

  const getQualityColor = (quality: string) => {
    switch (quality) {
      case 'excellent': return 'text-cue-success';
      case 'good': return 'text-cue-info';
      case 'fair': return 'text-cue-warn';
      case 'poor': return 'text-cue-danger';
      default: return 'text-cue-muted';
    }
  };

  const getQualityIcon = (quality: string) => {
    if (quality === 'poor') return <WifiOff className="w-4 h-4" />;
    if (quality === 'fair') return <AlertTriangle className="w-4 h-4" />;
    return <Wifi className="w-4 h-4" />;
  };

  return (
    <div className={`bg-cue-bg border border-white/[0.08] rounded-cue p-3 space-y-3 ${className}`}>
      {/* Header */}
      <div className="flex items-center gap-2">
        <Activity className="w-4 h-4 text-cue-lime" />
        <span className="text-sm font-medium text-cue-text">Recording Quality</span>
      </div>

      {/* Quality Badge */}
      <div className="flex items-center gap-2">
        <div className={`${getQualityColor(metrics.videoQuality)}`}>
          {getQualityIcon(metrics.videoQuality)}
        </div>
        <div>
          <div className="text-xs text-cue-faint">Video Quality</div>
          <div className={`text-sm font-medium capitalize ${getQualityColor(metrics.videoQuality)}`}>
            {metrics.videoQuality}
          </div>
        </div>
      </div>

      {/* Audio Level Meter */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <span className="text-cue-muted">Audio Level</span>
          <span className="text-cue-text font-medium">{Math.round(metrics.audioLevel)}%</span>
        </div>
        <div className="w-full bg-white/5 rounded-full h-1.5 overflow-hidden">
          <div
            className="h-full transition-all duration-150 bg-gradient-to-r from-cue-success via-cue-warn to-cue-danger"
            style={{ width: `${metrics.audioLevel}%` }}
          />
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div>
          <div className="text-cue-faint">FPS</div>
          <div className="text-cue-text font-medium">{metrics.fps}</div>
        </div>
        <div>
          <div className="text-cue-faint">Bitrate</div>
          <div className="text-cue-text font-medium">{(metrics.bitrate / 1000).toFixed(1)}M</div>
        </div>
        <div>
          <div className="text-cue-faint">Bandwidth</div>
          <div className="text-cue-text font-medium">{metrics.bandwidth.toFixed(1)} Mbps</div>
        </div>
      </div>
    </div>
  );
}
