'use client';

import {
  Video, Mic, Volume2, HardDrive, Wifi, Upload, Info,
  AlertTriangle, Clock, Zap, Circle, Square, Loader2, Gauge,
} from 'lucide-react';
import { RecordingQualityIndicator } from '../../RecordingQualityIndicator';

type RecordingState = 'idle' | 'recording' | 'paused' | 'stopped';

interface QualitySettings {
  streamingQuality: '480p' | '720p' | '1080p';
  videoQuality: '480p' | '720p' | '1080p' | '4k';
  audioQuality: 'voice' | 'high' | 'maximum' | 'lossless';
  autoVolume: boolean;
  noiseReduction: boolean;
  [key: string]: unknown;
}

interface RecordingSettingsPanelProps {
  isRecording: boolean;
  recordingState: RecordingState;
  currentRecording: { title: string } | null;
  recordingMode: string;
  qualitySettings: QualitySettings;
  updateQualitySettings: (settings: Partial<QualitySettings>) => void;
  uploadTiming: 'during' | 'after';
  setUploadTiming: (timing: 'during' | 'after') => void;
  uploadStats: {
    uploading: number;
    uploadSpeed: number;
    uploadedSize: number;
    totalSize: number;
  };
  duration: number;
  totalSize: number;
  isStarting: boolean;
  showQualityIndicator: boolean;
  setShowQualityIndicator: (val: boolean) => void;
  role: string | undefined;
  onStart: () => void;
  onStop: () => void;
  formatDuration: (ms: number) => string;
  formatSize: (bytes: number) => string;
  formatSpeed: (bps: number) => string;
}

export function RecordingSettingsPanel({
  isRecording,
  recordingState,
  currentRecording,
  recordingMode,
  qualitySettings,
  updateQualitySettings,
  uploadTiming,
  setUploadTiming,
  uploadStats,
  duration,
  totalSize,
  isStarting,
  showQualityIndicator,
  setShowQualityIndicator,
  role,
  onStart,
  onStop,
  formatDuration,
  formatSize,
  formatSpeed,
}: RecordingSettingsPanelProps) {
  return (
    <div className="space-y-6 max-w-3xl">
      {/* Active Recording Status */}
      {(isRecording || recordingState === 'paused' || recordingState === 'stopped') && (
        <div className="space-y-4 backdrop-blur-xl bg-white/5 border border-white/10 rounded-xl p-5">
          {/* Status Header with Animated Dot */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="relative">
                <div className={`w-3 h-3 rounded-full ${
                  recordingState === 'recording' ? 'bg-red-500' :
                  recordingState === 'paused' ? 'bg-yellow-500' :
                  'bg-gray-500'
                }`} />
                {recordingState === 'recording' && (
                  <>
                    <div className="absolute inset-0 w-3 h-3 rounded-full bg-red-500 animate-ping" />
                    <div className="absolute inset-0 w-3 h-3 rounded-full bg-red-400 animate-pulse" />
                  </>
                )}
              </div>
              <div>
                <h4 className="text-white font-semibold">
                  {recordingState === 'recording' ? '🔴 Recording' :
                   recordingState === 'paused' ? '⏸️ Paused' :
                   '⏹️ Recording Stopped'}
                </h4>
                {recordingState === 'recording' && (
                  <div className="text-xs text-white/40 animate-pulse">Live</div>
                )}
              </div>
            </div>

            {/* Quality Indicator Toggle */}
            {recordingState === 'recording' && (
              <button
                onClick={() => setShowQualityIndicator(!showQualityIndicator)}
                className="p-1.5 hover:bg-white/5 rounded transition-colors"
              >
                <Gauge className={`w-4 h-4 ${showQualityIndicator ? 'text-opus-purple-600' : 'text-white/60'}`} />
              </button>
            )}
          </div>

          {/* Recording Title */}
          {currentRecording && (
            <div className="text-sm p-2 rounded bg-white/5">
              <span className="text-white/40">Title: </span>
              <span className="text-white font-medium">{currentRecording.title}</span>
            </div>
          )}

          {/* Stats Grid */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex items-center gap-3 bg-white/5 p-3 rounded-lg border border-white/10">
              <div className="p-2 rounded-lg bg-red-500/20">
                <Clock className="w-5 h-5 text-red-400" />
              </div>
              <div>
                <div className="text-white/40 text-xs">Duration</div>
                <div className="text-white font-bold text-lg">{formatDuration(duration)}</div>
              </div>
            </div>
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

          {/* Mode & Upload Info */}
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

          {/* Upload Speed */}
          {(uploadStats.uploading > 0 || uploadStats.uploadSpeed > 0) && (
            <div className="flex items-center gap-3 p-3 bg-purple-500/10 border border-purple-500/20 rounded-lg">
              <div className="p-2 rounded-lg bg-purple-500/20">
                <Zap className="w-5 h-5 text-purple-400 animate-pulse" />
              </div>
              <div>
                <div className="text-xs text-purple-200/60">Upload Speed</div>
                <div className="text-lg font-bold text-purple-200">{formatSpeed(uploadStats.uploadSpeed)}</div>
              </div>
            </div>
          )}

          {/* Quality Indicator */}
          {showQualityIndicator && recordingState === 'recording' && (
            <RecordingQualityIndicator />
          )}

          {/* Control Buttons */}
          <div className="flex gap-2">
            {role === 'host' && (
              <>
                {recordingState === 'idle' && (
                  <button
                    onClick={onStart}
                    disabled={isStarting}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-medium transition-all disabled:opacity-50"
                  >
                    {isStarting ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        Starting...
                      </>
                    ) : (
                      <>
                        <Circle className="w-5 h-5 fill-current" />
                        Start Recording
                      </>
                    )}
                  </button>
                )}

                {(recordingState === 'recording' || recordingState === 'paused') && (
                  <button
                    onClick={onStop}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gray-600 hover:bg-gray-700 text-white font-medium transition-all"
                  >
                    <Square className="w-5 h-5" />
                    Stop Recording
                  </button>
                )}
              </>
            )}

            {role !== 'host' && recordingState !== 'idle' && (
              <div className="flex-1 px-4 py-3 rounded-xl bg-gray-800/50 border border-gray-700 text-gray-400 text-sm text-center">
                Recording controls are only available to the host
              </div>
            )}

            {role !== 'host' && recordingState === 'idle' && (
              <div className="flex-1 px-4 py-3 rounded-xl bg-gray-800/50 border border-gray-700 text-gray-400 text-sm text-center">
                Only the host can start recording
              </div>
            )}
          </div>
        </div>
      )}

      {/* Recording Indicator */}
      {isRecording && (
        <div className="relative backdrop-blur-xl bg-gradient-to-r from-red-500/10 to-[#7C3AED]/10 border border-red-500/30 rounded-xl p-4 overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-red-500/5 to-[#7C3AED]/5 animate-pulse" />
          <div className="relative flex items-center gap-2 text-sm text-red-300">
            <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse shadow-lg shadow-red-500/50" />
            <AlertTriangle className="w-4 h-4" />
            <span className="font-medium">Recording in progress - Quality settings are locked</span>
          </div>
        </div>
      )}

      {/* Info Banner */}
      <div className="relative backdrop-blur-xl bg-gradient-to-r from-opus-purple-600/10 to-[#7C3AED]/5 border border-opus-purple-600/20 rounded-xl p-4 overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
        <div className="relative flex items-center gap-2 text-sm text-opus-purple-600">
          <HardDrive className="w-4 h-4" />
          <span>Bandwidth savings: <strong>Up to 80% less upload during streaming!</strong> We always stream at lower quality and record at maximum quality.</span>
        </div>
      </div>

      {/* Streaming Quality */}
      <div className="space-y-3">
        <label className="text-white font-medium flex items-center gap-2">
          <Wifi className="w-4 h-4 text-opus-purple-600" />
          Streaming Quality (Live Preview)
        </label>
        <div className="grid grid-cols-3 gap-3">
          {(['480p', '720p', '1080p'] as const).map((quality) => (
            <button
              key={quality}
              onClick={() => !isRecording && updateQualitySettings({ streamingQuality: quality })}
              disabled={isRecording}
              className={`px-4 py-3 rounded-xl text-sm font-medium transition-all backdrop-blur-xl ${
                qualitySettings.streamingQuality === quality
                  ? 'bg-gradient-to-r from-opus-purple-600/20 to-[#7C3AED]/10 text-white border border-opus-purple-600/50 shadow-lg shadow-opus-purple-600/20'
                  : 'bg-white/5 border border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
              } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              {quality}
            </button>
          ))}
        </div>
      </div>

      {/* Recording Quality */}
      <div className="space-y-3">
        <label className="text-white font-medium flex items-center gap-2">
          <Video className="w-4 h-4 text-opus-purple-600" />
          Recording Quality (Saved Files)
        </label>
        <div className="grid grid-cols-2 gap-3">
          {(['480p', '720p', '1080p', '4k'] as const).map((quality) => (
            <button
              key={quality}
              onClick={() => !isRecording && updateQualitySettings({ videoQuality: quality })}
              disabled={isRecording}
              className={`px-4 py-4 rounded-xl text-left transition-all backdrop-blur-xl ${
                qualitySettings.videoQuality === quality
                  ? 'bg-gradient-to-r from-opus-purple-600/20 to-[#7C3AED]/10 text-white border border-opus-purple-600/50 shadow-lg shadow-opus-purple-600/20'
                  : 'bg-white/5 border border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
              } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <div className="font-medium">{quality.toUpperCase()}</div>
              <div className="text-xs text-gray-500 mt-1">
                {quality === '480p' && '0.5 GB/hour'}
                {quality === '720p' && '1.1 GB/hour'}
                {quality === '1080p' && '2.2 GB/hour'}
                {quality === '4k' && '8.5 GB/hour'}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Audio Quality */}
      <div className="space-y-3">
        <label className="text-white font-medium flex items-center gap-2">
          <Mic className="w-4 h-4 text-opus-purple-600" />
          Audio Quality
        </label>
        <div className="grid grid-cols-2 gap-3">
          {[
            { value: 'voice', label: 'Voice', bitrate: '64 kbps' },
            { value: 'high', label: 'High', bitrate: '192 kbps' },
            { value: 'maximum', label: 'Maximum', bitrate: '320 kbps' },
            { value: 'lossless', label: 'Lossless', bitrate: '1.5 Mbps' },
          ].map((option) => (
            <button
              key={option.value}
              onClick={() => updateQualitySettings({ audioQuality: option.value as QualitySettings['audioQuality'] })}
              className={`px-4 py-4 rounded-xl text-left transition-all backdrop-blur-xl ${
                qualitySettings.audioQuality === option.value
                  ? 'bg-gradient-to-r from-opus-purple-600/20 to-[#7C3AED]/10 text-white border border-opus-purple-600/50 shadow-lg shadow-opus-purple-600/20'
                  : 'bg-white/5 border border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
              }`}
            >
              <div className="font-medium">{option.label}</div>
              <div className="text-xs text-gray-500 mt-1">{option.bitrate}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Audio Enhancements */}
      <div className="space-y-4 backdrop-blur-xl bg-white/5 border border-white/10 rounded-xl p-5">
        <h4 className="text-white font-medium flex items-center gap-2">
          <Volume2 className="w-4 h-4 text-opus-purple-600" />
          Audio Enhancements
        </h4>

        <div className="flex items-center justify-between">
          <div>
            <label className="text-white font-medium text-sm">Auto Volume Control</label>
            <p className="text-xs text-gray-400 mt-0.5">Automatically balance volume levels</p>
          </div>
          <button
            onClick={() => updateQualitySettings({ autoVolume: !qualitySettings.autoVolume })}
            className={`relative w-14 h-7 rounded-full transition-colors ${
              qualitySettings.autoVolume ? 'bg-opus-purple-600' : 'bg-gray-600'
            }`}
          >
            <div
              className={`absolute top-0.5 w-6 h-6 bg-white rounded-full transition-transform shadow-lg ${
                qualitySettings.autoVolume ? 'right-0.5' : 'left-0.5'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between">
          <div>
            <label className="text-white font-medium text-sm">Noise Reduction</label>
            <p className="text-xs text-gray-400 mt-0.5">Remove background noise</p>
          </div>
          <button
            onClick={() => updateQualitySettings({ noiseReduction: !qualitySettings.noiseReduction })}
            className={`relative w-14 h-7 rounded-full transition-colors ${
              qualitySettings.noiseReduction ? 'bg-opus-purple-600' : 'bg-gray-600'
            }`}
          >
            <div
              className={`absolute top-0.5 w-6 h-6 bg-white rounded-full transition-transform shadow-lg ${
                qualitySettings.noiseReduction ? 'right-0.5' : 'left-0.5'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Upload Timing */}
      <div className="backdrop-blur-xl bg-white/5 border border-white/10 rounded-xl p-5">
        <h4 className="text-white font-medium flex items-center gap-2 mb-4">
          <Upload className="w-5 h-5 text-opus-purple-600" />
          Upload Timing
        </h4>
        <div className="space-y-2">
          {[
            { value: 'during', label: 'During Stream', desc: 'Upload recordings continuously as you record', recommended: true },
            { value: 'after', label: 'After Session Ends', desc: 'Upload all recordings when you leave the session (solo only)', recommended: false },
          ].map((option) => (
            <button
              key={option.value}
              onClick={() => setUploadTiming(option.value as 'during' | 'after')}
              className={`w-full px-4 py-3 rounded-xl text-left transition-all backdrop-blur-xl ${
                uploadTiming === option.value
                  ? 'bg-gradient-to-r from-opus-purple-600/20 to-[#7C3AED]/10 text-white border border-opus-purple-600/50 shadow-lg shadow-opus-purple-600/20'
                  : 'bg-opus-dark-900/50 border border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="font-medium text-sm">{option.label}</span>
                {option.recommended && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-opus-purple-600/30 text-opus-purple-600 border border-opus-purple-600/50">
                    DEFAULT
                  </span>
                )}
              </div>
              <div className="text-xs text-gray-500 mt-0.5">{option.desc}</div>
            </button>
          ))}
        </div>
        <div className="mt-3 text-xs text-gray-400 bg-white/5 border border-white/10 rounded-lg p-3">
          <span className="text-opus-purple-600 font-medium">Note:</span> Distributed recordings (with multiple participants) always upload during recording, regardless of this setting.
        </div>
      </div>

      {/* Info Note */}
      <div className="relative backdrop-blur-xl bg-blue-500/10 border border-blue-500/20 rounded-xl p-5 overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
        <div className="relative flex items-start gap-3">
          <Info className="w-5 h-5 text-blue-400 flex-shrink-0 mt-0.5" />
          <div className="text-sm text-blue-300">
            <p className="font-medium">Recordings saved locally first</p>
            <p className="text-blue-400 mt-1">
              Your recordings are always saved to your browser first, then uploaded based on your timing preference. This ensures you never lose data, even if your connection drops.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
