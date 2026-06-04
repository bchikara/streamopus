'use client';

import { logger } from '@/lib/logger';

import { useState, useEffect } from 'react';
import { X, Wifi, Sparkles } from 'lucide-react';
import {
  RecordingQuality,
  UploadPreference,
  RecordingSettings,
  QUALITY_PRESETS,
  UPLOAD_PREFERENCES,
} from '@/types/recording';
import {
  detectNetworkSpeed,
  NetworkSpeedResult,
  NetworkSpeedDetector
} from '@/lib/network/NetworkSpeedDetector';
import { DualQualityCapture } from '@/lib/recording/DualQualityCapture';

interface RecordingSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentSettings: RecordingSettings;
  onSave: (settings: RecordingSettings) => void;
}

export function RecordingSettingsModal({
  isOpen,
  onClose,
  currentSettings,
  onSave
}: RecordingSettingsModalProps) {
  const [settings, setSettings] = useState<RecordingSettings>(currentSettings);
  const [networkSpeed, setNetworkSpeed] = useState<NetworkSpeedResult | null>(null);
  const [isDetectingNetwork, setIsDetectingNetwork] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);

  useEffect(() => {
    setSettings(currentSettings);
  }, [currentSettings]);

  // Detect network speed on mount
  useEffect(() => {
    if (isOpen && !networkSpeed) {
      detectNetwork();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot detection when the modal opens; detectNetwork is recreated each render and sets networkSpeed, so depending on either would cause re-detection/loops
  }, [isOpen]);

  const detectNetwork = async () => {
    setIsDetectingNetwork(true);
    try {
      const result = await detectNetworkSpeed();
      setNetworkSpeed(result);
      setShowSuggestions(true);
    } catch (error) {
      logger.error('[RecordingSettings] Network detection failed:', error);
    } finally {
      setIsDetectingNetwork(false);
    }
  };

  const applySuggestedSettings = () => {
    if (networkSpeed) {
      setSettings({
        quality: networkSpeed.suggestedRecordingQuality,
        uploadPreference: settings.uploadPreference, // Keep current preference
        streamQuality: networkSpeed.suggestedStreamingQuality
      });
      setShowSuggestions(false);
    }
  };

  if (!isOpen) return null;

  const handleSave = () => {
    onSave(settings);
    onClose();
  };

  // Calculate bandwidth savings
  const bandwidthSavings = DualQualityCapture.getBandwidthSavings(
    settings.quality,
    settings.streamQuality
  );

  const shouldUseDualCapture = DualQualityCapture.shouldUseDualCapture(
    settings.quality,
    settings.streamQuality
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="relative w-full max-w-2xl bg-[#1a1a1a] rounded-lg shadow-2xl border border-[#333] p-6 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold text-white">Recording Settings</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors"
          >
            <X size={24} />
          </button>
        </div>

        {/* Network Speed Indicator */}
        {networkSpeed && (
          <div className="mb-6 p-4 bg-[#0A0A0A] border border-[#333] rounded-lg">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Wifi className="w-5 h-5 text-[#FF6600]" />
                <h3 className="font-semibold text-white">Network Quality</h3>
              </div>
              <button
                onClick={detectNetwork}
                disabled={isDetectingNetwork}
                className="text-xs text-[#FF6600] hover:text-[#FF6600]/80 disabled:opacity-50"
              >
                {isDetectingNetwork ? 'Detecting...' : 'Retest'}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 mb-3">
              <div className="text-sm">
                <div className="text-white/40">Download</div>
                <div className="text-white font-medium">
                  {networkSpeed.downloadSpeedMbps.toFixed(1)} Mbps
                </div>
              </div>
              <div className="text-sm">
                <div className="text-white/40">Upload</div>
                <div className="text-white font-medium">
                  {networkSpeed.uploadSpeedMbps.toFixed(1)} Mbps
                </div>
              </div>
              <div className="text-sm">
                <div className="text-white/40">Latency</div>
                <div className="text-white font-medium">
                  {networkSpeed.latencyMs.toFixed(0)} ms
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-2xl">
                {NetworkSpeedDetector.getQualityEmoji(networkSpeed.quality)}
              </span>
              <span className="text-sm text-white/60">
                {NetworkSpeedDetector.getQualityDescription(networkSpeed.quality)}
              </span>
            </div>
          </div>
        )}

        {/* Suggestions Banner */}
        {showSuggestions && networkSpeed && (
          <div className="mb-6 p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
            <div className="flex items-start gap-3">
              <Sparkles className="w-5 h-5 text-blue-400 mt-0.5" />
              <div className="flex-1">
                <h4 className="font-semibold text-blue-200 mb-1">
                  Suggested Settings Based on Your Network
                </h4>
                <p className="text-sm text-blue-300 mb-3">
                  Recording: {QUALITY_PRESETS[networkSpeed.suggestedRecordingQuality].label} •
                  Streaming: {networkSpeed.suggestedStreamingQuality}
                </p>
                <button
                  onClick={applySuggestedSettings}
                  className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg text-sm font-medium transition-colors"
                >
                  Apply Suggested Settings
                </button>
              </div>
              <button
                onClick={() => setShowSuggestions(false)}
                className="text-blue-400 hover:text-blue-300"
              >
                <X size={18} />
              </button>
            </div>
          </div>
        )}

        {/* Bandwidth Savings Info */}
        {shouldUseDualCapture && bandwidthSavings.percentage > 0 && (
          <div className="mb-6 p-4 bg-green-500/10 border border-green-500/30 rounded-lg">
            <div className="flex gap-3">
              <span className="text-2xl">⚡</span>
              <div className="flex-1">
                <h4 className="font-semibold text-green-200 mb-1">
                  Dual-Quality Recording Active
                </h4>
                <p className="text-sm text-green-300">
                  Recording at {QUALITY_PRESETS[settings.quality].label} while streaming at {settings.streamQuality}.
                  Saving {bandwidthSavings.percentage}% bandwidth ({(bandwidthSavings.saved / (1024 * 1024)).toFixed(1)} Mbps) during stream!
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Recording Quality Section */}
        <div className="mb-8">
          <h3 className="text-lg font-semibold text-white mb-4">Recording Quality</h3>
          <p className="text-sm text-gray-400 mb-4">
            Choose the quality for your local recording. Higher quality = larger file size.
          </p>

          <div className="space-y-3">
            {(Object.keys(QUALITY_PRESETS) as RecordingQuality[]).map((quality) => {
              const preset = QUALITY_PRESETS[quality];
              const isSelected = settings.quality === quality;

              return (
                <button
                  key={quality}
                  onClick={() => setSettings({ ...settings, quality })}
                  className={`w-full text-left p-4 rounded-lg border-2 transition-all ${
                    isSelected
                      ? 'border-[#FF6600] bg-[#FF6600]/10'
                      : 'border-[#333] bg-[#0A0A0A] hover:border-[#444]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-3 mb-1">
                        <span className="text-white font-semibold">{preset.label}</span>
                        <span className="text-xs text-gray-500">
                          {preset.width}×{preset.height} @ {preset.frameRate}fps
                        </span>
                      </div>
                      <p className="text-sm text-gray-400">{preset.description}</p>
                    </div>
                    {isSelected && (
                      <div className="ml-4">
                        <div className="w-5 h-5 rounded-full bg-[#FF6600] flex items-center justify-center">
                          <div className="w-2 h-2 rounded-full bg-white" />
                        </div>
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Stream Quality Section */}
        <div className="mb-8">
          <h3 className="text-lg font-semibold text-white mb-4">Stream Quality</h3>
          <p className="text-sm text-gray-400 mb-4">
            Quality for live streaming to other participants. Lower = better for slow internet.
          </p>

          <div className="grid grid-cols-3 gap-3">
            {(['1080p', '720p', '480p'] as const).map((streamQuality) => {
              const isSelected = settings.streamQuality === streamQuality;
              return (
                <button
                  key={streamQuality}
                  onClick={() => setSettings({ ...settings, streamQuality })}
                  className={`p-4 rounded-lg border-2 transition-all ${
                    isSelected
                      ? 'border-[#FF6600] bg-[#FF6600]/10'
                      : 'border-[#333] bg-[#0A0A0A] hover:border-[#444]'
                  }`}
                >
                  <div className="text-center">
                    <div className="text-white font-semibold">{streamQuality}</div>
                    <div className="text-xs text-gray-500 mt-1">
                      {streamQuality === '1080p' && 'High'}
                      {streamQuality === '720p' && 'Medium'}
                      {streamQuality === '480p' && 'Low'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Upload Preference Section */}
        <div className="mb-8">
          <h3 className="text-lg font-semibold text-white mb-4">Upload Timing</h3>
          <p className="text-sm text-gray-400 mb-4">
            Choose when to upload your recording chunks to cloud storage.
          </p>

          <div className="space-y-3">
            {(Object.keys(UPLOAD_PREFERENCES) as UploadPreference[]).map((pref) => {
              const info = UPLOAD_PREFERENCES[pref];
              const isSelected = settings.uploadPreference === pref;

              return (
                <button
                  key={pref}
                  onClick={() => setSettings({ ...settings, uploadPreference: pref })}
                  className={`w-full text-left p-4 rounded-lg border-2 transition-all ${
                    isSelected
                      ? 'border-[#FF6600] bg-[#FF6600]/10'
                      : 'border-[#333] bg-[#0A0A0A] hover:border-[#444]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3 flex-1">
                      <span className="text-2xl">{info.icon}</span>
                      <div>
                        <div className="text-white font-semibold mb-1">{info.label}</div>
                        <p className="text-sm text-gray-400">{info.description}</p>
                      </div>
                    </div>
                    {isSelected && (
                      <div className="ml-4">
                        <div className="w-5 h-5 rounded-full bg-[#FF6600] flex items-center justify-center">
                          <div className="w-2 h-2 rounded-full bg-white" />
                        </div>
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Info Box */}
        <div className="bg-blue-500/10 border border-blue-500/30 rounded-lg p-4 mb-6">
          <div className="flex gap-3">
            <span className="text-2xl">ℹ️</span>
            <div className="flex-1">
              <p className="text-sm text-blue-200">
                <strong>How it works:</strong> Your recording quality is independent of stream quality.
                You can record in 4K while streaming in 720p to save bandwidth!
              </p>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 px-6 py-3 border-2 border-[#333] rounded-lg text-white hover:border-[#444] transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="flex-1 px-6 py-3 bg-[#FF6600] rounded-lg text-white font-semibold hover:bg-[#FF6600]/90 transition-colors"
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
