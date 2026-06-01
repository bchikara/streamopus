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
      case 'excellent': return 'text-green-400';
      case 'good': return 'text-blue-400';
      case 'fair': return 'text-yellow-400';
      case 'poor': return 'text-red-400';
      default: return 'text-white/60';
    }
  };

  const getQualityIcon = (quality: string) => {
    if (quality === 'poor') return <WifiOff className="w-4 h-4" />;
    if (quality === 'fair') return <AlertTriangle className="w-4 h-4" />;
    return <Wifi className="w-4 h-4" />;
  };

  return (
    <div className={`bg-[#0A0A0A] border border-white/10 rounded-lg p-3 space-y-3 ${className}`}>
      {/* Header */}
      <div className="flex items-center gap-2">
        <Activity className="w-4 h-4 text-[#FF6600]" />
        <span className="text-sm font-medium text-white">Recording Quality</span>
      </div>

      {/* Quality Badge */}
      <div className="flex items-center gap-2">
        <div className={`${getQualityColor(metrics.videoQuality)}`}>
          {getQualityIcon(metrics.videoQuality)}
        </div>
        <div>
          <div className="text-xs text-white/40">Video Quality</div>
          <div className={`text-sm font-medium capitalize ${getQualityColor(metrics.videoQuality)}`}>
            {metrics.videoQuality}
          </div>
        </div>
      </div>

      {/* Audio Level Meter */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <span className="text-white/60">Audio Level</span>
          <span className="text-white font-medium">{Math.round(metrics.audioLevel)}%</span>
        </div>
        <div className="w-full bg-white/5 rounded-full h-1.5 overflow-hidden">
          <div
            className="h-full transition-all duration-150 bg-gradient-to-r from-green-500 via-yellow-500 to-red-500"
            style={{ width: `${metrics.audioLevel}%` }}
          />
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div>
          <div className="text-white/40">FPS</div>
          <div className="text-white font-medium">{metrics.fps}</div>
        </div>
        <div>
          <div className="text-white/40">Bitrate</div>
          <div className="text-white font-medium">{(metrics.bitrate / 1000).toFixed(1)}M</div>
        </div>
        <div>
          <div className="text-white/40">Bandwidth</div>
          <div className="text-white font-medium">{metrics.bandwidth.toFixed(1)} Mbps</div>
        </div>
      </div>
    </div>
  );
}
