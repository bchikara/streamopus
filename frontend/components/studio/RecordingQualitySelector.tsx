'use client';

import { ChevronDown, Info, HardDrive } from 'lucide-react';
import { useState } from 'react';

export type VideoQuality = 'low' | 'medium' | 'high' | 'maximum' | 'lossless';
export type AudioQuality = 'voice' | 'high' | 'maximum' | 'lossless';

interface QualityPreset {
  value: string;
  label: string;
  resolution?: string;
  bitrate: string;
  fps?: number;
  estimatedSize: string;
  description: string;
  recommended?: boolean;
}

interface RecordingQualitySelectorProps {
  videoQuality: VideoQuality;
  audioQuality: AudioQuality;
  streamingVideoQuality: VideoQuality;
  separateQuality: boolean;
  onVideoQualityChange: (quality: VideoQuality) => void;
  onAudioQualityChange: (quality: AudioQuality) => void;
  onStreamingVideoQualityChange: (quality: VideoQuality) => void;
  onSeparateQualityChange: (enabled: boolean) => void;
}

const videoQualityPresets: Record<VideoQuality, QualityPreset> = {
  low: {
    value: 'low',
    label: 'Low Quality',
    resolution: '360p',
    bitrate: '0.5 Mbps',
    fps: 24,
    estimatedSize: '0.2 GB/hour',
    description: 'Minimal bandwidth, lower quality',
  },
  medium: {
    value: 'medium',
    label: 'Medium Quality',
    resolution: '720p',
    bitrate: '2.5 Mbps',
    fps: 30,
    estimatedSize: '1.1 GB/hour',
    description: 'Balanced quality and file size',
    recommended: true,
  },
  high: {
    value: 'high',
    label: 'High Quality',
    resolution: '1080p',
    bitrate: '5 Mbps',
    fps: 30,
    estimatedSize: '2.2 GB/hour',
    description: 'Great for most recordings',
  },
  maximum: {
    value: 'maximum',
    label: 'Maximum Quality',
    resolution: '1080p',
    bitrate: '10 Mbps',
    fps: 60,
    estimatedSize: '4.5 GB/hour',
    description: 'Professional quality, smooth',
  },
  lossless: {
    value: 'lossless',
    label: 'Lossless',
    resolution: '1080p',
    bitrate: '20 Mbps',
    fps: 60,
    estimatedSize: '9 GB/hour',
    description: 'Maximum quality, large files',
  },
};

const audioQualityPresets: Record<AudioQuality, QualityPreset> = {
  voice: {
    value: 'voice',
    label: 'Voice (Mono)',
    bitrate: '64 kbps',
    estimatedSize: '28 MB/hour',
    description: 'Optimized for speech',
    recommended: true,
  },
  high: {
    value: 'high',
    label: 'High Quality',
    bitrate: '192 kbps',
    estimatedSize: '85 MB/hour',
    description: 'CD quality, stereo',
  },
  maximum: {
    value: 'maximum',
    label: 'Maximum Quality',
    bitrate: '320 kbps',
    estimatedSize: '140 MB/hour',
    description: 'Studio quality, stereo',
  },
  lossless: {
    value: 'lossless',
    label: 'Lossless',
    bitrate: '1.5 Mbps',
    estimatedSize: '690 MB/hour',
    description: 'Uncompressed, production',
  },
};

export default function RecordingQualitySelector({
  videoQuality,
  audioQuality,
  streamingVideoQuality,
  separateQuality,
  onVideoQualityChange,
  onAudioQualityChange,
  onStreamingVideoQualityChange,
  onSeparateQualityChange,
}: RecordingQualitySelectorProps) {
  const [showInfo, setShowInfo] = useState<string | null>(null);

  const selectedVideoPreset = videoQualityPresets[videoQuality];
  const selectedAudioPreset = audioQualityPresets[audioQuality];
  const selectedStreamingPreset = videoQualityPresets[streamingVideoQuality];

  return (
    <div className="space-y-5">
      {/* Separate Quality Toggle */}
      <div className="bg-[#2a2d45]/50 border border-white/10 rounded-xl p-4">
        <div className="flex items-start justify-between">
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <label className="text-white font-medium text-sm">Separate Streaming & Recording Quality</label>
              <button
                onMouseEnter={() => setShowInfo('separate')}
                onMouseLeave={() => setShowInfo(null)}
                className="text-gray-400 hover:text-white transition-colors relative"
              >
                <Info className="w-4 h-4" />
                {showInfo === 'separate' && (
                  <div className="absolute left-0 top-6 w-64 bg-[#1a1d2e] border border-white/20 rounded-lg p-3 text-xs text-gray-300 z-10 shadow-xl">
                    Use lower quality for live preview (saves bandwidth) and higher quality for saved recordings (better for editing)
                  </div>
                )}
              </button>
            </div>
            <p className="text-xs text-gray-400 mt-1">
              Save bandwidth during streaming while recording at high quality
            </p>
          </div>
          <button
            onClick={() => onSeparateQualityChange(!separateQuality)}
            className={`relative w-14 h-7 rounded-full transition-colors flex-shrink-0 ${
              separateQuality ? 'bg-[#8b5cf6]' : 'bg-gray-600'
            }`}
          >
            <div
              className={`absolute top-0.5 w-6 h-6 bg-white rounded-full transition-transform ${
                separateQuality ? 'right-0.5' : 'left-0.5'
              }`}
            />
          </button>
        </div>

        {separateQuality && (
          <div className="mt-3 p-3 bg-purple-500/10 border border-purple-500/20 rounded-lg">
            <div className="flex items-center gap-2 text-xs text-purple-300">
              <HardDrive className="w-4 h-4" />
              <span>
                Bandwidth savings: <strong>{calculateBandwidthSavings(streamingVideoQuality, videoQuality)}</strong>
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Streaming Quality (only if separate quality enabled) */}
      {separateQuality && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <label className="text-white font-medium text-sm">Streaming Quality (Live Preview)</label>
            <button
              onMouseEnter={() => setShowInfo('streaming')}
              onMouseLeave={() => setShowInfo(null)}
              className="text-gray-400 hover:text-white transition-colors relative"
            >
              <Info className="w-4 h-4" />
              {showInfo === 'streaming' && (
                <div className="absolute left-0 top-6 w-64 bg-[#1a1d2e] border border-white/20 rounded-lg p-3 text-xs text-gray-300 z-10 shadow-xl">
                  Quality used for live preview during session. Lower quality saves bandwidth for real-time streaming.
                </div>
              )}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(videoQualityPresets) as VideoQuality[]).slice(0, 3).map((quality) => {
              const preset = videoQualityPresets[quality];
              const isSelected = streamingVideoQuality === quality;

              return (
                <button
                  key={quality}
                  onClick={() => onStreamingVideoQualityChange(quality)}
                  className={`relative px-3 py-2.5 rounded-lg text-left transition-all ${
                    isSelected
                      ? 'bg-white/15 border border-white/30'
                      : 'bg-[#2a2d45] border border-white/10 hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-white truncate">{preset.label}</div>
                      <div className="text-xs text-gray-400 mt-0.5">
                        {preset.resolution} • {preset.bitrate}
                      </div>
                    </div>
                    {isSelected && (
                      <div className="w-2 h-2 bg-purple-500 rounded-full flex-shrink-0 mt-1.5" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Video Recording Quality */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <label className="text-white font-medium text-sm">
            {separateQuality ? 'Recording Quality (Saved Files)' : 'Video Quality'}
          </label>
          <button
            onMouseEnter={() => setShowInfo('recording')}
            onMouseLeave={() => setShowInfo(null)}
            className="text-gray-400 hover:text-white transition-colors relative"
          >
            <Info className="w-4 h-4" />
            {showInfo === 'recording' && (
              <div className="absolute left-0 top-6 w-64 bg-[#1a1d2e] border border-white/20 rounded-lg p-3 text-xs text-gray-300 z-10 shadow-xl">
                Quality used for saved recordings. Higher quality gives better results for editing but uses more storage.
              </div>
            )}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(videoQualityPresets) as VideoQuality[]).map((quality) => {
            const preset = videoQualityPresets[quality];
            const isSelected = videoQuality === quality;

            return (
              <button
                key={quality}
                onClick={() => onVideoQualityChange(quality)}
                className={`relative px-3 py-3 rounded-lg text-left transition-all ${
                  isSelected
                    ? 'bg-white/15 border border-white/30'
                    : 'bg-[#2a2d45] border border-white/10 hover:bg-white/10'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <div className="text-sm font-medium text-white truncate">{preset.label}</div>
                      {preset.recommended && (
                        <span className="px-1.5 py-0.5 bg-purple-500/20 text-purple-300 text-[10px] font-medium rounded">
                          Recommended
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-gray-400 mt-0.5">
                      {preset.resolution} • {preset.fps}fps
                    </div>
                    <div className="text-xs text-gray-500 mt-1">
                      {preset.bitrate} • {preset.estimatedSize}
                    </div>
                  </div>
                  {isSelected && (
                    <div className="w-2 h-2 bg-purple-500 rounded-full flex-shrink-0 mt-1.5" />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected quality info */}
        <div className="bg-[#2a2d45]/50 border border-white/10 rounded-lg p-3">
          <div className="text-xs text-gray-400">
            {selectedVideoPreset.description}
          </div>
        </div>
      </div>

      {/* Audio Quality */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <label className="text-white font-medium text-sm">Audio Quality</label>
          <button
            onMouseEnter={() => setShowInfo('audio')}
            onMouseLeave={() => setShowInfo(null)}
            className="text-gray-400 hover:text-white transition-colors relative"
          >
            <Info className="w-4 h-4" />
            {showInfo === 'audio' && (
              <div className="absolute left-0 top-6 w-64 bg-[#1a1d2e] border border-white/20 rounded-lg p-3 text-xs text-gray-300 z-10 shadow-xl">
                Audio recording quality. Higher quality preserves more detail for podcasts and music.
              </div>
            )}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(audioQualityPresets) as AudioQuality[]).map((quality) => {
            const preset = audioQualityPresets[quality];
            const isSelected = audioQuality === quality;

            return (
              <button
                key={quality}
                onClick={() => onAudioQualityChange(quality)}
                className={`relative px-3 py-3 rounded-lg text-left transition-all ${
                  isSelected
                    ? 'bg-white/15 border border-white/30'
                    : 'bg-[#2a2d45] border border-white/10 hover:bg-white/10'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <div className="text-sm font-medium text-white truncate">{preset.label}</div>
                      {preset.recommended && (
                        <span className="px-1.5 py-0.5 bg-purple-500/20 text-purple-300 text-[10px] font-medium rounded">
                          Recommended
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-gray-400 mt-0.5">
                      {preset.bitrate}
                    </div>
                    <div className="text-xs text-gray-500 mt-1">
                      {preset.estimatedSize}
                    </div>
                  </div>
                  {isSelected && (
                    <div className="w-2 h-2 bg-purple-500 rounded-full flex-shrink-0 mt-1.5" />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected quality info */}
        <div className="bg-[#2a2d45]/50 border border-white/10 rounded-lg p-3">
          <div className="text-xs text-gray-400">
            {selectedAudioPreset.description}
          </div>
        </div>
      </div>
    </div>
  );
}

// Helper function to calculate bandwidth savings
function calculateBandwidthSavings(streamingQuality: VideoQuality, recordingQuality: VideoQuality): string {
  const getBitrate = (quality: VideoQuality): number => {
    const bitrates: Record<VideoQuality, number> = {
      low: 0.5,
      medium: 2.5,
      high: 5,
      maximum: 10,
      lossless: 20,
    };
    return bitrates[quality];
  };

  const streamingBitrate = getBitrate(streamingQuality);
  const recordingBitrate = getBitrate(recordingQuality);

  if (streamingBitrate >= recordingBitrate) return 'None';

  const savings = ((recordingBitrate - streamingBitrate) / recordingBitrate) * 100;
  return `${Math.round(savings)}% less bandwidth`;
}
