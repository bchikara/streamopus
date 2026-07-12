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
        <div className="space-y-4 backdrop-blur-xl bg-white/5 border border-white/[0.08] rounded-cue-lg p-5">
          {/* Status Header with Animated Dot */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="relative">
                <div className={`w-3 h-3 rounded-full ${
                  recordingState === 'recording' ? 'bg-cue-danger' :
                  recordingState === 'paused' ? 'bg-cue-warn' :
                  'bg-cue-muted'
                }`} />
                {recordingState === 'recording' && (
                  <>
                    <div className="absolute inset-0 w-3 h-3 rounded-full bg-cue-danger animate-ping" />
                    <div className="absolute inset-0 w-3 h-3 rounded-full bg-cue-danger animate-pulse" />
                  </>
                )}
              </div>
              <div>
                <h4 className="text-cue-text font-semibold">
                  {recordingState === 'recording' ? '🔴 Recording' :
                   recordingState === 'paused' ? '⏸️ Paused' :
                   '⏹️ Recording Stopped'}
                </h4>
                {recordingState === 'recording' && (
                  <div className="text-xs text-cue-muted animate-pulse">Live</div>
                )}
              </div>
            </div>

            {/* Quality Indicator Toggle */}
            {recordingState === 'recording' && (
              <button
                onClick={() => setShowQualityIndicator(!showQualityIndicator)}
                className="p-1.5 hover:bg-white/5 rounded transition-colors"
              >
                <Gauge className={`w-4 h-4 ${showQualityIndicator ? 'text-cue-lime' : 'text-cue-muted'}`} />
              </button>
            )}
          </div>

          {/* Recording Title */}
          {currentRecording && (
            <div className="text-sm p-2 rounded bg-white/5">
              <span className="text-cue-muted">Title: </span>
              <span className="text-cue-text font-medium">{currentRecording.title}</span>
            </div>
          )}

          {/* Stats Grid */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex items-center gap-3 bg-white/5 p-3 rounded-cue border border-white/[0.08]">
              <div className="p-2 rounded-cue bg-cue-danger/20">
                <Clock className="w-5 h-5 text-cue-danger" />
              </div>
              <div>
                <div className="text-cue-muted text-xs">Duration</div>
                <div className="text-cue-text font-bold text-lg">{formatDuration(duration)}</div>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-white/5 p-3 rounded-cue border border-white/[0.08]">
              <div className="p-2 rounded-cue bg-cue-lime/15">
                <HardDrive className="w-5 h-5 text-cue-lime" />
              </div>
              <div>
                <div className="text-cue-muted text-xs">Size</div>
                <div className="text-cue-text font-bold text-lg">{formatSize(totalSize)}</div>
              </div>
            </div>
          </div>

          {/* Mode & Upload Info */}
          <div className="flex gap-3 text-xs">
            <div>
              <span className="text-cue-muted">Mode: </span>
              <span className="text-cue-text">
                {recordingMode === 'audio-video' ? 'Video + Audio' : 'Audio Only'}
              </span>
            </div>
            <div>
              <span className="text-cue-muted">Upload: </span>
              <span className="text-cue-text">
                {uploadTiming === 'during' ? 'During Stream' : 'After Session'}
              </span>
            </div>
          </div>

          {/* Upload Speed */}
          {(uploadStats.uploading > 0 || uploadStats.uploadSpeed > 0) && (
            <div className="flex items-center gap-3 p-3 bg-cue-lime/10 border border-cue-lime/25 rounded-cue">
              <div className="p-2 rounded-cue bg-cue-lime/15">
                <Zap className="w-5 h-5 text-cue-lime animate-pulse" />
              </div>
              <div>
                <div className="text-xs text-cue-muted">Upload Speed</div>
                <div className="text-lg font-bold text-cue-lime">{formatSpeed(uploadStats.uploadSpeed)}</div>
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
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-cue-lg bg-cue-danger hover:bg-cue-danger/90 text-white font-medium transition-all disabled:opacity-50"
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
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-cue-lg bg-cue-raised hover:bg-cue-raised/80 text-cue-text font-medium transition-all"
                  >
                    <Square className="w-5 h-5" />
                    Stop Recording
                  </button>
                )}
              </>
            )}

            {role !== 'host' && recordingState !== 'idle' && (
              <div className="flex-1 px-4 py-3 rounded-cue-lg bg-cue-raised border border-white/[0.08] text-cue-muted text-sm text-center">
                Recording controls are only available to the host
              </div>
            )}

            {role !== 'host' && recordingState === 'idle' && (
              <div className="flex-1 px-4 py-3 rounded-cue-lg bg-cue-raised border border-white/[0.08] text-cue-muted text-sm text-center">
                Only the host can start recording
              </div>
            )}
          </div>
        </div>
      )}

      {/* Recording Indicator */}
      {isRecording && (
        <div className="relative backdrop-blur-xl bg-cue-danger/10 border border-cue-danger/30 rounded-cue-lg p-4 overflow-hidden">
          <div className="absolute inset-0 bg-cue-danger/5 animate-pulse" />
          <div className="relative flex items-center gap-2 text-sm text-cue-danger">
            <div className="w-2 h-2 bg-cue-danger rounded-full animate-pulse shadow-lg shadow-cue-danger/50" />
            <AlertTriangle className="w-4 h-4" />
            <span className="font-medium">Recording in progress - Quality settings are locked</span>
          </div>
        </div>
      )}

      {/* Info Banner */}
      <div className="relative backdrop-blur-xl bg-cue-lime/10 border border-cue-lime/25 rounded-cue-lg p-4 overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
        <div className="relative flex items-center gap-2 text-sm text-cue-lime">
          <HardDrive className="w-4 h-4" />
          <span>Bandwidth savings: <strong>Up to 80% less upload during streaming!</strong> We always stream at lower quality and record at maximum quality.</span>
        </div>
      </div>

      {/* Streaming Quality */}
      <div className="space-y-3">
        <label className="text-cue-text font-medium flex items-center gap-2">
          <Wifi className="w-4 h-4 text-cue-lime" />
          Streaming Quality (Live Preview)
        </label>
        <div className="grid grid-cols-3 gap-3">
          {(['480p', '720p', '1080p'] as const).map((quality) => (
            <button
              key={quality}
              onClick={() => !isRecording && updateQualitySettings({ streamingQuality: quality })}
              disabled={isRecording}
              className={`px-4 py-3 rounded-cue-lg text-sm font-medium transition-all backdrop-blur-xl ${
                qualitySettings.streamingQuality === quality
                  ? 'bg-cue-lime/15 text-cue-lime border border-cue-lime/25 shadow-cue-card'
                  : 'bg-white/5 border border-white/[0.08] text-cue-muted hover:bg-white/10 hover:text-cue-text'
              } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              {quality}
            </button>
          ))}
        </div>
      </div>

      {/* Recording Quality */}
      <div className="space-y-3">
        <label className="text-cue-text font-medium flex items-center gap-2">
          <Video className="w-4 h-4 text-cue-lime" />
          Recording Quality (Saved Files)
        </label>
        <div className="grid grid-cols-2 gap-3">
          {(['480p', '720p', '1080p', '4k'] as const).map((quality) => (
            <button
              key={quality}
              onClick={() => !isRecording && updateQualitySettings({ videoQuality: quality })}
              disabled={isRecording}
              className={`px-4 py-4 rounded-cue-lg text-left transition-all backdrop-blur-xl ${
                qualitySettings.videoQuality === quality
                  ? 'bg-cue-lime/15 text-cue-lime border border-cue-lime/25 shadow-cue-card'
                  : 'bg-white/5 border border-white/[0.08] text-cue-muted hover:bg-white/10 hover:text-cue-text'
              } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <div className="font-medium">{quality.toUpperCase()}</div>
              <div className="text-xs text-cue-faint mt-1">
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
        <label className="text-cue-text font-medium flex items-center gap-2">
          <Mic className="w-4 h-4 text-cue-lime" />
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
              className={`px-4 py-4 rounded-cue-lg text-left transition-all backdrop-blur-xl ${
                qualitySettings.audioQuality === option.value
                  ? 'bg-cue-lime/15 text-cue-lime border border-cue-lime/25 shadow-cue-card'
                  : 'bg-white/5 border border-white/[0.08] text-cue-muted hover:bg-white/10 hover:text-cue-text'
              }`}
            >
              <div className="font-medium">{option.label}</div>
              <div className="text-xs text-cue-faint mt-1">{option.bitrate}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Audio Enhancements */}
      <div className="space-y-4 backdrop-blur-xl bg-white/5 border border-white/[0.08] rounded-cue-lg p-5">
        <h4 className="text-cue-text font-medium flex items-center gap-2">
          <Volume2 className="w-4 h-4 text-cue-lime" />
          Audio Enhancements
        </h4>

        <div className="flex items-center justify-between">
          <div>
            <label className="text-cue-text font-medium text-sm">Auto Volume Control</label>
            <p className="text-xs text-cue-muted mt-0.5">Automatically balance volume levels</p>
          </div>
          <button
            onClick={() => updateQualitySettings({ autoVolume: !qualitySettings.autoVolume })}
            className={`relative w-14 h-7 rounded-full transition-colors ${
              qualitySettings.autoVolume ? 'bg-cue-lime' : 'bg-cue-raised'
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
            <label className="text-cue-text font-medium text-sm">Noise Reduction</label>
            <p className="text-xs text-cue-muted mt-0.5">Remove background noise</p>
          </div>
          <button
            onClick={() => updateQualitySettings({ noiseReduction: !qualitySettings.noiseReduction })}
            className={`relative w-14 h-7 rounded-full transition-colors ${
              qualitySettings.noiseReduction ? 'bg-cue-lime' : 'bg-cue-raised'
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
      <div className="backdrop-blur-xl bg-white/5 border border-white/[0.08] rounded-cue-lg p-5">
        <h4 className="text-cue-text font-medium flex items-center gap-2 mb-4">
          <Upload className="w-5 h-5 text-cue-lime" />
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
              className={`w-full px-4 py-3 rounded-cue-lg text-left transition-all backdrop-blur-xl ${
                uploadTiming === option.value
                  ? 'bg-cue-lime/15 text-cue-lime border border-cue-lime/25 shadow-cue-card'
                  : 'bg-cue-bg/50 border border-white/[0.08] text-cue-muted hover:bg-white/10 hover:text-cue-text'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="font-medium text-sm">{option.label}</span>
                {option.recommended && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-cue-lime/15 text-cue-lime border border-cue-lime/25">
                    DEFAULT
                  </span>
                )}
              </div>
              <div className="text-xs text-cue-faint mt-0.5">{option.desc}</div>
            </button>
          ))}
        </div>
        <div className="mt-3 text-xs text-cue-muted bg-white/5 border border-white/[0.08] rounded-cue p-3">
          <span className="text-cue-lime font-medium">Note:</span> Distributed recordings (with multiple participants) always upload during recording, regardless of this setting.
        </div>
      </div>

      {/* Info Note */}
      <div className="relative backdrop-blur-xl bg-cue-info/10 border border-cue-info/20 rounded-cue-lg p-5 overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
        <div className="relative flex items-start gap-3">
          <Info className="w-5 h-5 text-cue-info flex-shrink-0 mt-0.5" />
          <div className="text-sm text-cue-info">
            <p className="font-medium">Recordings saved locally first</p>
            <p className="text-cue-info/80 mt-1">
              Your recordings are always saved to your browser first, then uploaded based on your timing preference. This ensures you never lose data, even if your connection drops.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
